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

#[derive(Deserialize)]
struct DesktopSession {
    token: String,
    user_id: String,
}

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
    let request = request.ok_or("empty")?;
    let target = request
        .strip_prefix("GET ")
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

async fn authenticate(
    base: &url::Url,
    open: impl FnOnce(&url::Url) -> Result<(), Failure>,
) -> Result<(Client, DesktopSession, AuthUser), Failure> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|_| "network")?;
    let port = listener.local_addr().map_err(|_| "network")?.port();
    let state = nonce()?;
    let verifier = nonce()?;
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let mut url = base.join("/desktop/google").map_err(|_| "invalid")?;
    url.query_pairs_mut()
        .append_pair("state", &state)
        .append_pair("challenge", &challenge)
        .append_pair("port", &port.to_string());
    open(&url)?;
    let code = loop {
        let (socket, _) = listener.accept().await.map_err(|_| "network")?;
        if let Ok(result) = timeout(Duration::from_secs(3), receive(socket, &state, port)).await {
            // A browser can close a speculative connection without a request.
            if result == Err("empty") {
                continue;
            }
            break result?;
        }
    };
    drop(listener);

    // Isolate cookies until both the exchange and the account lookup succeed.
    let client = http_builder()
        .map_err(|_| "network")?
        .redirect(reqwest::redirect::Policy::none())
        .cookie_store(true)
        .user_agent(concat!("Manifold-Desktop/", env!("CARGO_PKG_VERSION")))
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|_| "network")?;
    let exchange = base
        .join("sessions/google/desktop")
        .map_err(|_| "invalid")?;
    let response = client
        .post(exchange)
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
    let cookie = {
        let mut cookies = response.cookies().filter(|c| c.name() == "session_id");
        let token = cookies.next().ok_or("invalid")?.value().to_owned();
        if cookies.next().is_some() {
            return Err("invalid");
        }
        token
    };
    let session: DesktopSession = response.json().await.map_err(|_| "invalid")?;
    if session.token.is_empty() || cookie != session.token {
        return Err("invalid");
    }
    let response = client
        .get(base.join("user").map_err(|_| "invalid")?)
        .send()
        .await
        .map_err(|_| "network")?;
    if response.status().is_server_error() {
        return Err("network");
    }
    let user: AuthUser = api_json(response).await.map_err(|_| "invalid")?;
    if session.user_id.is_empty() || session.user_id != user.id {
        return Err("invalid");
    }
    Ok((client, session, user))
}

#[tauri::command]
pub(super) fn cancel_google(state: tauri::State<'_, ApiState>) {
    cancel(&state);
}

fn cancel(state: &ApiState) {
    if let Ok(mut active) = state.google_attempt.lock() {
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
    let base = configured_base().map_err(|_| "invalid")?;
    let result = login(&state, &base, open_browser, save_session_token).await;
    if !matches!(result, Err("busy")) {
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
    result
}

async fn login(
    state: &ApiState,
    base: &url::Url,
    open: impl FnOnce(&url::Url) -> Result<(), Failure>,
    save: impl FnOnce(&str) -> Result<(), String>,
) -> Result<AuthUser, Failure> {
    let _change = state.session_change.try_lock().map_err(|_| "busy")?;
    let cancelled = Arc::new(Notify::new());
    {
        let mut active = state.google_attempt.lock().map_err(|_| "invalid")?;
        *active = Some(cancelled.clone());
    }
    let attempt = authenticate(base, open);
    let result = tokio::select! {
        biased;
        _ = cancelled.notified() => return Err("cancelled"),
        result = timeout(Duration::from_secs(300), attempt) => result.unwrap_or(Err("expired")),
    };
    let mut active = state.google_attempt.lock().map_err(|_| "invalid")?;
    if active.take().is_none() {
        return Err("cancelled");
    }
    let (client, session, user) = result?;
    let mut current = state.client.lock().map_err(|_| "invalid")?;
    save(&session.token).map_err(|_| "invalid")?;
    *current = client;
    Ok(user)
}

#[cfg(test)]
mod tests;
