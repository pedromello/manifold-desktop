use super::*;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use sha2::{Digest, Sha256};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::{TcpListener, TcpStream},
    sync::Notify,
    time::timeout,
};

type Failure = &'static str;
static ACTIVE: Mutex<Option<Arc<Notify>>> = Mutex::new(None);

fn nonce() -> Result<String, Failure> {
    let mut bytes = [0; 32];
    getrandom::fill(&mut bytes).map_err(|_| "invalid")?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

fn callback(target: &str, state: &str) -> Result<String, Failure> {
    let query = target.strip_prefix("/callback?").ok_or("invalid")?;
    let mut code = None;
    let mut matched = false;
    for part in query.split('&') {
        match part.split_once('=') {
            Some(("state", value)) if !matched && value == state => matched = true,
            Some(("error", "access_denied")) if code.is_none() => code = Some(Err("cancelled")),
            Some(("code", value)) if code.is_none() && value.len() == 43 => {
                let bytes = URL_SAFE_NO_PAD.decode(value).map_err(|_| "invalid")?;
                if bytes.len() != 32 {
                    return Err("invalid");
                }
                code = Some(Ok(value.to_owned()));
            }
            _ => return Err("invalid"),
        }
    }
    if !matched {
        return Err("invalid");
    }
    code.ok_or("invalid")?
}

async fn receive(mut socket: TcpStream, state: &str, port: u16) -> Result<String, Failure> {
    let reader = BufReader::new((&mut socket).take(16384));
    let mut lines = reader.lines();
    let request = lines.next_line().await.map_err(|_| "invalid")?;
    let target = request
        .as_deref()
        .and_then(|line| line.strip_prefix("GET "))
        .and_then(|line| line.strip_suffix(" HTTP/1.1"))
        .ok_or("invalid")?;
    let mut host = false;
    loop {
        let line = lines.next_line().await.map_err(|_| "invalid")?;
        let line = line.ok_or("invalid")?;
        if line.is_empty() {
            break;
        }
        let (name, value) = line.split_once(':').ok_or("invalid")?;
        if name.eq_ignore_ascii_case("host") {
            if host || value.trim() != format!("127.0.0.1:{port}") {
                return Err("invalid");
            }
            host = true;
        }
    }
    if !host {
        return Err("invalid");
    }
    let result = callback(target, state);
    let _ = socket
        .write_all(b"HTTP/1.1 200 OK\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nContent-Type: text/plain\r\nConnection: close\r\n\r\nVolte ao Manifold Desktop / Return to Manifold Desktop.")
        .await;
    result
}

fn open_browser(url: &url::Url) -> Result<(), Failure> {
    #[cfg(target_os = "windows")]
    let mut command = {
        let mut cmd = std::process::Command::new("rundll32.exe");
        cmd.arg("url.dll,FileProtocolHandler");
        cmd
    };
    #[cfg(target_os = "macos")]
    let mut command = std::process::Command::new("open");
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let mut command = std::process::Command::new("xdg-open");
    let mut child = command
        .arg(url.as_str())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map_err(|_| "network")?;
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

async fn authenticate() -> Result<(Client, SessionApiResponse, AuthUser), Failure> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|_| "network")?;
    let port = listener.local_addr().map_err(|_| "network")?.port();
    let state = nonce()?;
    let verifier = nonce()?;
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let mut url = configured_base()
        .map_err(|_| "invalid")?
        .join("/desktop/google")
        .map_err(|_| "invalid")?;
    url.query_pairs_mut()
        .append_pair("state", &state)
        .append_pair("challenge", &challenge)
        .append_pair("port", &port.to_string());
    open_browser(&url)?;
    let code = loop {
        let (socket, _) = listener.accept().await.map_err(|_| "network")?;
        if let Ok(result) = timeout(Duration::from_secs(3), receive(socket, &state, port)).await {
            break result?;
        }
    };
    drop(listener);

    // Isolate cookies until both the exchange and the account lookup succeed.
    let client = http_builder()
        .map_err(|_| "network")?
        .redirect(reqwest::redirect::Policy::none())
        .cookie_store(true)
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|_| "network")?;
    let response = client
        .post(api_url("sessions/google/desktop").map_err(|_| "invalid")?)
        .json(&serde_json::json!({"code": code, "state": state, "verifier": verifier}))
        .send()
        .await
        .map_err(|_| "network")?;
    if response.status() != StatusCode::CREATED {
        return Err(if response.status().is_server_error() {
            "network"
        } else {
            "invalid"
        });
    }
    let cookie = response
        .cookies()
        .find(|cookie| cookie.name() == "session_id")
        .ok_or("invalid")?
        .value()
        .to_owned();
    let session: SessionApiResponse = response.json().await.map_err(|_| "invalid")?;
    if session.token.is_empty() || cookie != session.token {
        return Err("invalid");
    }
    let response = client
        .get(api_url("user").map_err(|_| "invalid")?)
        .send()
        .await
        .map_err(|_| "network")?;
    let user = api_json(response).await.map_err(|_| "invalid")?;
    Ok((client, session, user))
}

#[tauri::command]
pub(super) fn cancel_google() {
    if let Ok(mut active) = ACTIVE.lock() {
        if let Some(sender) = active.take() {
            sender.notify_one();
        }
    }
}

#[tauri::command]
pub(super) async fn google_login(
    state: tauri::State<'_, ApiState>,
    window: tauri::Window,
) -> Result<AuthUser, Failure> {
    let cancelled = Arc::new(Notify::new());
    {
        let mut active = ACTIVE.lock().map_err(|_| "invalid")?;
        if active.is_some() {
            return Err("busy");
        }
        *active = Some(cancelled.clone());
    }
    let result = tokio::select! {
        biased;
        _ = cancelled.notified() => return Err("cancelled"),
        result = timeout(Duration::from_secs(300), authenticate()) => result.unwrap_or(Err("expired")),
    };
    let mut active = ACTIVE.lock().map_err(|_| "invalid")?;
    if !active.as_ref().is_some_and(|a| Arc::ptr_eq(a, &cancelled)) {
        return Err("cancelled");
    }
    *active = None;
    let _ = window.set_focus();
    let (client, session, user) = result?;
    let mut current = state.client.lock().map_err(|_| "invalid")?;
    save_session_token(&session.token).map_err(|_| "invalid")?;
    *current = client;
    Ok(user)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn binds_return_to_attempt() {
        let state = nonce().unwrap();
        let code = nonce().unwrap();
        let path = format!("/callback?state={state}&code={code}");
        assert_eq!(callback(&path, &state), Ok(code));
        assert_eq!(callback(&path, "another"), Err("invalid"));
        assert_eq!(callback(&format!("{path}&code=x"), &state), Err("invalid"));
        assert_eq!(callback("/callback?state=a&code=x", "a"), Err("invalid"));
        assert_eq!(
            callback("/callback?error=access_denied&state=a", "a"),
            Err("cancelled")
        );
    }
}
