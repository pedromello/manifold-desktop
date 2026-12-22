use super::*;
use serde_json::{json, Value};
use tokio::sync::oneshot;

fn test_state() -> ApiState {
    ApiState {
        client: Mutex::new(build_api_client(None).unwrap()),
        session_change: tokio::sync::Mutex::new(()),
        google_attempt: Mutex::new(None),
    }
}

#[test]
fn binds_return_to_attempt() {
    let state = nonce().unwrap();
    let code = nonce().unwrap();
    let path = format!("/callback?state={state}&code={code}");
    assert_eq!(callback(&path, &state), Ok(code));
    assert_eq!(callback(&path, "another"), Err("invalid"));
    for suffix in ["&code=x", "&state=a", "&error=access_denied", "&other=y"] {
        let target = format!("{path}{suffix}");
        assert_eq!(callback(&target, &state), Err("invalid"));
    }
    assert_eq!(callback("/callback?state=a&code=x", "a"), Err("invalid"));
    assert_eq!(
        callback("/callback?error=access_denied&state=a", "a"),
        Err("cancelled")
    );
    assert_eq!(
        callback("/callback?error=access_denied&state=b", "a"),
        Err("invalid")
    );
}

async fn listener() -> (TcpListener, url::Url) {
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = server.local_addr().unwrap();
    let base = format!("http://{address}/api/v1/").parse().unwrap();
    (server, base)
}

#[tokio::test]
async fn accepts_only_local_get_with_exact_host_and_path() {
    let (server, base) = listener().await;
    let port = base.port().unwrap();
    let host = format!("Host: 127.0.0.1:{port}");
    let path = "/callback?state=a&error=access_denied";
    for (method, target, headers) in [
        ("POST", path, host.clone()),
        ("GET", "/other?state=a&error=access_denied", host.clone()),
        ("GET", path, "Host: localhost".to_string()),
        ("GET", path, format!("{host}\r\n{host}")),
        ("GET", path, String::new()),
    ] {
        let mut peer = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
        let request = format!("{method} {target} HTTP/1.1\r\n{headers}\r\n\r\n");
        peer.write_all(request.as_bytes()).await.unwrap();
        let (socket, _) = server.accept().await.unwrap();
        assert_eq!(receive(socket, "a", port).await, Err("invalid"));
    }
}

#[tokio::test]
async fn cancellation_releases_the_attempt_and_blocks_concurrent_login() {
    let state = test_state();
    let (_server, base) = listener().await;
    let (send, opened) = oneshot::channel();
    let open = |_: &url::Url| {
        send.send(()).unwrap();
        Ok(())
    };
    let first = login(&state, &base, open, |_| panic!());
    let stop = async {
        opened.await.unwrap();
        let second = login(&state, &base, |_| panic!(), |_| panic!()).await;
        assert_eq!(second.unwrap_err(), "busy");
        cancel(&state);
    };
    let pair = async { tokio::join!(first, stop) };
    let (result, ()) = timeout(Duration::from_secs(5), pair).await.unwrap();
    assert_eq!(result.unwrap_err(), "cancelled");
    let retry = login(&state, &base, |_| Err("network"), |_| panic!()).await;
    assert_eq!(retry.unwrap_err(), "network");
}

// Synthetic HTTP peer. Tests never open a browser, contact the site or use the OS vault.
async fn request(server: &TcpListener, route: &str, signed_in: bool) -> (TcpStream, Vec<u8>) {
    let (socket, _) = server.accept().await.unwrap();
    let mut reader = BufReader::new(socket);
    let mut line = String::new();
    reader.read_line(&mut line).await.unwrap();
    assert_eq!(line, format!("{route} HTTP/1.1\r\n"));
    let mut size = 0;
    let mut cookie = None;
    loop {
        line.clear();
        assert_ne!(reader.read_line(&mut line).await.unwrap(), 0);
        if line == "\r\n" {
            break;
        }
        let (name, value) = line.split_once(':').unwrap();
        match name.to_ascii_lowercase().as_str() {
            "content-length" => size = value.trim().parse().unwrap(),
            "cookie" => cookie = Some(value.trim().to_owned()),
            _ => {}
        }
    }
    assert_eq!(cookie.as_deref(), signed_in.then_some("session_id=test"));
    let mut body = vec![0; size];
    reader.read_exact(&mut body).await.unwrap();
    (reader.into_inner(), body)
}

async fn respond(mut socket: TcpStream, status: &str, headers: &str, body: Value) {
    let reply = format!(
        "HTTP/1.1 {status}\r\n{headers}Content-Type: application/json\r\nConnection: close\r\n\r\n{body}"
    );
    socket.write_all(reply.as_bytes()).await.unwrap();
}

async fn browser(url: url::Url, server: &TcpListener, outcome: &str) {
    assert_eq!(url.path(), "/desktop/google");
    let query: HashMap<_, _> = url.query_pairs().collect();
    assert_eq!(query.len(), 3);
    let state = &query["state"];
    let port: u16 = query["port"].parse().unwrap();
    assert!(port >= 1024);
    let decoded = URL_SAFE_NO_PAD.decode(state.as_bytes()).unwrap();
    assert_eq!(decoded.len(), 32);
    let code = nonce().unwrap();
    let target = format!("http://127.0.0.1:{port}/callback?state={state}&code={code}");
    drop(TcpStream::connect(("127.0.0.1", port)).await.unwrap());
    let client = Client::builder().no_proxy().build().unwrap();
    let response = client.get(&target).send().await.unwrap();
    assert_eq!(response.headers()["cache-control"], "no-store");
    assert!(!response.text().await.unwrap().contains(&code));

    let route = "POST /api/v1/sessions/google/desktop";
    let (socket, body) = request(server, route, false).await;
    let payload: Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(payload.as_object().unwrap().len(), 3);
    assert_eq!(payload["state"].as_str(), Some(state.as_ref()));
    assert_eq!(payload["code"], code);
    let verifier = payload["verifier"].as_str().unwrap();
    assert_eq!(URL_SAFE_NO_PAD.decode(verifier).unwrap().len(), 32);
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    assert_eq!(challenge.as_str(), query["challenge"].as_ref());
    assert!(!url.as_str().contains(verifier));
    if outcome == "redirect" {
        let location = "Location: /unexpected\r\n";
        respond(socket, "307 Temporary Redirect", location, json!({})).await;
        return;
    }
    if outcome == "expired" {
        respond(socket, "401 Unauthorized", "", json!({})).await;
        return;
    }
    let cookie = "Set-Cookie: session_id=test; HttpOnly; Path=/\r\n";
    let token = if outcome == "cookie" { "other" } else { "test" };
    let session = json!({"token":token,"user_id":"one"});
    respond(socket, "201 Created", cookie, session).await;
    if outcome == "cookie" {
        return;
    }
    let (socket, _) = request(server, "GET /api/v1/user", true).await;
    let id = if outcome == "identity" { "two" } else { "one" };
    let account = json!({"id":id,"username":"demo","email":"demo@example.test"});
    respond(socket, "200 OK", "", account).await;
}

#[tokio::test]
async fn exchanges_only_bound_returns_and_detaches_even_if_revocation_fails() {
    for outcome in ["cookie", "identity", "expired", "redirect", "success"] {
        let state = test_state();
        let (server, base) = listener().await;
        let (send, opened) = oneshot::channel();
        let open = |url: &url::Url| {
            send.send(url.clone()).unwrap();
            Ok(())
        };
        let save = |token: &str| {
            assert_eq!(outcome, "success");
            assert_eq!(token, "test");
            Ok(())
        };
        let flow = async {
            let native = login(&state, &base, open, save);
            let site = async { browser(opened.await.unwrap(), &server, outcome).await };
            tokio::join!(native, site).0
        };
        let result = timeout(Duration::from_secs(10), flow).await.unwrap();
        if outcome == "success" {
            let user = result.unwrap();
            assert_eq!(user.id, "one");
            let public = serde_json::to_value(user).unwrap();
            assert_eq!(public.as_object().unwrap().len(), 3);
            assert_eq!(public["username"], "demo");
            assert_eq!(public["email"], "demo@example.test");
            let mut removed = false;
            let sessions = base.join("sessions").unwrap();
            let logout = end_session(&state, sessions, || {
                removed = true;
                Ok(())
            });
            let revoke = async {
                let (socket, _) = request(&server, "DELETE /api/v1/sessions", true).await;
                drop(socket);
            };
            let pair = async { tokio::join!(logout, revoke) };
            let (result, ()) = timeout(Duration::from_secs(5), pair).await.unwrap();
            assert!(result.is_err());
            assert!(removed);
        } else {
            assert_eq!(result.unwrap_err(), "invalid");
        }
        let client = state.client().unwrap();
        let probe = client.get(base.join("user").unwrap()).send();
        let anonymous = async {
            let (socket, _) = request(&server, "GET /api/v1/user", false).await;
            respond(socket, "401 Unauthorized", "", json!({})).await;
        };
        let pair = async { tokio::join!(probe, anonymous) };
        let (result, ()) = timeout(Duration::from_secs(5), pair).await.unwrap();
        assert_eq!(result.unwrap().status(), StatusCode::UNAUTHORIZED);
    }
}
