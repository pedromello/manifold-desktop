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

#[tokio::test(start_paused = true)]
async fn browser_timeout_clears_the_attempt_and_allows_retry() {
    let state = test_state();
    let (_server, base) = listener().await;
    let start = tokio::time::Instant::now();
    let result = login(&state, &base, |_| Ok(()), |_| panic!()).await;
    assert_eq!(result.unwrap_err(), "expired");
    assert_eq!(start.elapsed().as_secs(), 300);
    assert!(state.google_attempt.lock().unwrap().is_none());
    let retry = login(&state, &base, |_| Err("network"), |_| panic!()).await;
    assert_eq!(retry.unwrap_err(), "network");
}

// Synthetic HTTP peer. Tests never open a browser, contact the site or use the OS vault.
async fn request(
    server: &TcpListener,
    route: &str,
    expected_cookie: Option<&str>,
) -> (TcpStream, Vec<u8>) {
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
    assert_eq!(cookie.as_deref(), expected_cookie);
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
    let state: &str = &query["state"];
    let port: u16 = query["port"].parse().unwrap();
    assert!(port >= 1024);
    let decoded = URL_SAFE_NO_PAD.decode(state.as_bytes()).unwrap();
    assert_eq!(decoded.len(), 32);
    let code = nonce().unwrap();
    let result = if outcome == "denied" {
        "error=access_denied".to_string()
    } else {
        format!("code={code}")
    };
    let target = format!("http://127.0.0.1:{port}/callback?state={state}&{result}");
    drop(TcpStream::connect(("127.0.0.1", port)).await.unwrap());
    let client = Client::builder().no_proxy().build().unwrap();
    let response = client.get(&target).send().await.unwrap();
    assert_eq!(response.headers()["cache-control"], "no-store");
    assert_eq!(response.headers()["referrer-policy"], "no-referrer");
    let message = response.text().await.unwrap();
    assert!(!message.contains(&code));
    assert!(!message.contains(state));
    if outcome == "denied" {
        return;
    }

    let route = "POST /api/v1/sessions/google/desktop";
    let (socket, body) = request(server, route, None).await;
    let payload: Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(payload.as_object().unwrap().len(), 3);
    assert_eq!(payload["state"].as_str(), Some(state));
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
    let (id, token) = if outcome == "second" {
        ("two", "next")
    } else {
        ("one", "test")
    };
    let cookie = format!("session_id={token}");
    let headers = format!("Set-Cookie: {cookie}; HttpOnly; Path=/\r\n");
    let token = if outcome == "cookie" { "other" } else { token };
    let session = json!({"token":token,"user_id":id});
    respond(socket, "201 Created", &headers, session).await;
    if outcome == "cookie" {
        return;
    }
    let (socket, _) = request(server, "GET /api/v1/user", Some(&cookie)).await;
    let id = if outcome == "identity" { "two" } else { id };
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
                let (socket, _) =
                    request(&server, "DELETE /api/v1/sessions", Some("session_id=test")).await;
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
            let (socket, _) = request(&server, "GET /api/v1/user", None).await;
            respond(socket, "401 Unauthorized", "", json!({})).await;
        };
        let pair = async { tokio::join!(probe, anonymous) };
        let (result, ()) = timeout(Duration::from_secs(5), pair).await.unwrap();
        assert_eq!(result.unwrap().status(), StatusCode::UNAUTHORIZED);
    }
}

#[tokio::test]
async fn browser_denial_and_account_switch_do_not_reuse_a_session() {
    let state = test_state();
    let (server, base) = listener().await;
    let flow = async {
        for (outcome, id, token) in [
            ("denied", "", ""),
            ("success", "one", "test"),
            ("second", "two", "next"),
        ] {
            let (send, opened) = oneshot::channel();
            let mut saved = None;
            let open = |url: &url::Url| {
                send.send(url.clone()).unwrap();
                Ok(())
            };
            let save = |value: &str| {
                saved = Some(value.to_owned());
                Ok(())
            };
            let native = login(&state, &base, open, save);
            let site = async { browser(opened.await.unwrap(), &server, outcome).await };
            let (result, ()) = tokio::join!(native, site);
            if outcome == "denied" {
                assert_eq!(result.unwrap_err(), "cancelled");
                assert!(saved.is_none());
                continue;
            }
            assert_eq!(result.unwrap().id, id);
            assert_eq!(saved.as_deref(), Some(token));

            let revoke = async {
                let cookie = format!("session_id={token}");
                let (socket, _) = request(&server, "DELETE /api/v1/sessions", Some(&cookie)).await;
                respond(socket, "200 OK", "", json!({})).await;
            };
            let logout = end_session(&state, base.join("sessions").unwrap(), || {
                saved = None;
                Ok(())
            });
            tokio::join!(logout, revoke).0.unwrap();
            assert!(saved.is_none());
        }
    };
    timeout(Duration::from_secs(15), flow).await.unwrap();
}
