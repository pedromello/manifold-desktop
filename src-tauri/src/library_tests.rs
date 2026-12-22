use super::*;
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::thread;

fn entry() -> Value {
    json!({
        "id": "owned-1", "item_id": "game-1", "item_type": "GAME",
        "acquired_at": "2026-01-01T00:00:00Z",
        "game": {
            "id": "game-1", "title": "Example", "slug": "example",
            "description": "Example game", "developer_name": "Demo",
            "status": "ACTIVE", "purchase_mode": "PLATFORM",
            "media": {"icon": "https://example.test/icon.png"}
        }
    })
}

fn purchase() -> Value {
    json!({
        "game_id": "game-1", "created_at": "2026-02-01T00:00:00Z",
        "store_id": "shop", "store_name": null, "store_slug": null, "store_logo_url": null
    })
}

// Exercise the actual HTTP and decoding path with a fresh, unauthenticated
// loopback client. No system session or configured API origin is involved.
async fn fetch(pages: Vec<(&'static str, u16, Value)>) -> Result<LibraryCatalog, String> {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let base = url::Url::parse(&format!("http://{address}/api/v1/")).unwrap();
    let expected = pages.len();
    let (tx, rx) = std::sync::mpsc::channel();
    let server = thread::spawn(move || {
        for (path, status, body) in pages {
            let (mut socket, _) = listener.accept().unwrap();
            let mut input = BufReader::new(&socket);
            let mut line = String::new();
            input.read_line(&mut line).unwrap();
            assert_eq!(line, format!("GET /api/v1/{path}?limit=100 HTTP/1.1\r\n"));
            loop {
                line.clear();
                assert!(input.read_line(&mut line).unwrap() > 0);
                if line == "\r\n" {
                    break;
                }
            }
            tx.send(()).unwrap();
            let data = body.to_string();
            write!(
                socket,
                "HTTP/1.1 {status} Test\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{data}",
                data.len()
            )
            .unwrap();
        }
    });
    let client = Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(5))
        .build()
        .unwrap();
    let result = load_library(&client, &base).await;
    assert_eq!(rx.try_iter().count(), expected);
    server.join().unwrap();
    result
}

#[tokio::test]
async fn preserves_valid_entitlements_and_uses_outlet_only_as_fallback() {
    let missing = json!({"id":"gone", "acquired_at":"2026-01-02T00:00:00Z", "game":null});
    let library = json!({"games":[missing, entry()], "pagination":{"total_items":2}});
    let mut latest = purchase();
    latest["store_name"] = json!("Original");
    let mut older = purchase();
    older["store_id"] = Value::Null;
    older["created_at"] = json!("2026-01-01T00:00:00Z");
    let mut other = purchase();
    other["game_id"] = json!("unowned");
    let stores = json!({"stores":[{"id":"shop","slug":"demo","name":"Current","logo_url":null}]});
    let page = fetch(vec![
        ("library", 200, library),
        (
            "user/purchases",
            200,
            json!({"purchases":[latest, older, other]}),
        ),
        ("public/stores", 200, stores),
    ])
    .await
    .unwrap();
    assert_eq!(page.total, 1);
    assert!(page.attribution_warning.is_none());
    let game = &page.games[0];
    assert_eq!(game.purchase_mode, "PLATFORM");
    assert_eq!(game.acquired_at, "2026-02-01T00:00:00Z");
    assert_eq!(game.acquisition_type, "OUTLET");
    assert_eq!(
        game.icon_url.as_deref(),
        Some("https://example.test/icon.png")
    );
    let outlet = game.outlet.as_ref().unwrap();
    assert_eq!(outlet.name, "Original");
    assert_eq!(outlet.slug.as_deref(), Some("demo"));
}

#[tokio::test]
async fn purchase_failure_is_not_a_grant_or_a_library_failure() {
    for (status, reason) in [(403, "PURCHASES_HTTP_403"), (200, "PURCHASES_FORMAT")] {
        let mut row = entry();
        row["game"]["media"] = Value::Null;
        let page = fetch(vec![
            ("library", 200, json!({"games":[row]})),
            ("user/purchases", status, json!({"message":"not for IPC"})),
        ])
        .await
        .unwrap();
        assert_eq!(page.attribution_warning.as_deref(), Some(reason));
        assert_eq!(page.games[0].acquisition_type, "UNKNOWN");
        assert_eq!(page.games[0].acquired_at, "2026-01-01T00:00:00Z");
        assert_eq!(page.games[0].purchase_mode, "PLATFORM");
        assert!(page.games[0].icon_url.is_none());
        assert!(!serde_json::to_string(&page)
            .unwrap()
            .contains("not for IPC"));
    }
}

#[tokio::test]
async fn store_failure_preserves_purchase_and_does_not_grant_access() {
    for (status, reason) in [(503, "STORES_HTTP_503"), (200, "STORES_FORMAT")] {
        let mut row = entry();
        row["game"]["purchase_mode"] = json!("NINTENDO_ONLY");
        let page = fetch(vec![
            ("library", 200, json!({"games":[row]})),
            ("user/purchases", 200, json!({"purchases":[purchase()]})),
            ("public/stores", status, json!({"stores":null})),
        ])
        .await
        .unwrap();
        assert_eq!(page.attribution_warning.as_deref(), Some(reason));
        let game = &page.games[0];
        assert_eq!(game.acquisition_type, "OUTLET");
        assert_eq!(game.outlet.as_ref().unwrap().id, "shop");
        assert_eq!(game.purchase_mode, "UNAVAILABLE");
    }
}

#[tokio::test]
async fn grants_and_direct_purchases_do_not_require_public_stores() {
    let mut direct = purchase();
    direct["store_id"] = Value::Null;
    let mut grant = entry();
    grant["id"] = json!("owned-2");
    grant["game"]["id"] = json!("game-2");
    grant["game"]["slug"] = json!("other");
    grant["game"]["status"] = Value::Null;
    let page = fetch(vec![
        ("library", 200, json!({"games":[entry(), grant]})),
        ("user/purchases", 200, json!({"purchases":[direct]})),
    ])
    .await
    .unwrap();
    assert!(page.attribution_warning.is_none());
    assert_eq!(page.games[0].acquisition_type, "MANIFOLD_STORE");
    assert_eq!(page.games[1].acquisition_type, "GRANT");
    assert_eq!(page.games[1].purchase_mode, "UNAVAILABLE");
}

#[tokio::test]
async fn distinguishes_empty_library_from_invalid_data_and_http_errors() {
    let empty = fetch(vec![("library", 200, json!({"games":[]}))])
        .await
        .unwrap();
    assert_eq!(empty.total, 0);
    let mut orphan = entry();
    orphan["game"] = Value::Null;
    let unresolved = json!({"games":[orphan]});
    for (status, body, code) in [
        (401, json!({"message":"not for IPC"}), "LIBRARY_HTTP_401"),
        (500, json!({"message":"not for IPC"}), "LIBRARY_HTTP_500"),
        (200, json!({"games":null}), "LIBRARY_FORMAT"),
        (200, unresolved, "LIBRARY_NO_USABLE_GAMES"),
    ] {
        let error = fetch(vec![("library", status, body)]).await.unwrap_err();
        assert_eq!(error, code);
    }
}
