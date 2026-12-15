//! Folders to organize conversations. A conversation is in one folder at most; deleting a folder never deletes
//! its conversations, they go back to the general list.

use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, State};
use unicode_normalization::UnicodeNormalization;

use crate::i18n::{t, t_with};
use crate::storage::Database;
use crate::util::{is_plain_id, limited_name, to_message};
use crate::workspace;

pub const SCHEMA: &str = "
    CREATE TABLE folders (id TEXT PRIMARY KEY, name TEXT NOT NULL);
    ALTER TABLE conversations ADD COLUMN folder_id TEXT;
    CREATE INDEX conversations_folder ON conversations (folder_id);
";

/// A color the user gives a folder; without one it takes Nyra's accent
pub const COLOR_SCHEMA: &str = "ALTER TABLE folders ADD COLUMN color TEXT;";

/// Who wrote each conversation's last message and its start, kept on save so a folder's home doesn't open them all
pub const LAST_MESSAGE_SCHEMA: &str = "
    ALTER TABLE conversations ADD COLUMN last_role TEXT;
    ALTER TABLE conversations ADD COLUMN last_text TEXT;
";

/// The names the interface knows; each one has its shade in the light and the dark theme. Any other color is
/// stored as "#rrggbb", and the interface works out its shade for each theme.
const COLORS: &[&str] = &["green", "amber", "coral", "blue", "violet", "pink"];

fn is_color(color: &str) -> bool {
    COLORS.contains(&color)
        || (color.len() == 7
            && color.starts_with('#')
            && color[1..].chars().all(|c| c.is_ascii_hexdigit()))
}

pub const NAME_MAX: usize = 40;

#[derive(Serialize, Debug, PartialEq)]
pub struct Folder {
    id: String,
    name: String,
    color: Option<String>,
}

/// Names are compared like the app's searches: ignoring case and accents, so "trabajo" clashes with "Trabajo"
/// and "Diseno" with "Diseño". Folded as the interface folds them, one character at a time: the accents (the
/// combining marks U+0300 to U+036F) dropped, then lowercased, and kept as it was when that would change its length.
fn folded(name: &str) -> String {
    name.trim().chars().map(folded_char).collect()
}

fn folded_char(c: char) -> String {
    let simple: String = std::iter::once(c)
        .nfd()
        .filter(|m| !('\u{300}'..='\u{36f}').contains(m))
        .collect::<String>()
        .to_lowercase();
    // Lengths in UTF-16, as the interface measures them
    if simple.encode_utf16().count() == c.len_utf16() {
        simple
    } else {
        c.to_string()
    }
}

/// The frontend validates the same rules while typing; this keeps the database right whatever arrives.
fn valid_name(
    connection: &Connection,
    name: &str,
    except_id: Option<&str>,
) -> Result<String, String> {
    let name = limited_name(name, NAME_MAX, &t("native.folders.nameEmpty"))?;
    let taken = list(connection)
        .map_err(|e| e.to_string())?
        .into_iter()
        .any(|f| Some(f.id.as_str()) != except_id && folded(&f.name) == folded(&name));
    if taken {
        return Err(t_with("native.folders.nameTaken", &[("name", &name)]));
    }
    Ok(name)
}

fn valid_id(id: &str) -> Result<(), String> {
    is_plain_id(id)
        .then_some(())
        .ok_or_else(|| t("native.folders.invalid"))
}

fn list(connection: &Connection) -> rusqlite::Result<Vec<Folder>> {
    let mut statement = connection.prepare("SELECT id, name, color FROM folders")?;
    let rows = statement.query_map([], |row| {
        Ok(Folder {
            id: row.get(0)?,
            name: row.get(1)?,
            color: row.get(2)?,
        })
    })?;
    rows.collect()
}

fn exists(connection: &Connection, id: &str) -> rusqlite::Result<bool> {
    connection
        .query_row("SELECT 1 FROM folders WHERE id = ?1", params![id], |_| {
            Ok(())
        })
        .optional()
        .map(|found| found.is_some())
}

fn create(connection: &Connection, id: &str, name: &str) -> Result<Folder, String> {
    valid_id(id)?;
    let name = valid_name(connection, name, None)?;
    connection
        .execute(
            "INSERT INTO folders (id, name) VALUES (?1, ?2)",
            params![id, name],
        )
        .map_err(|e| e.to_string())?;
    Ok(Folder {
        id: id.to_string(),
        name,
        color: None,
    })
}

fn set_color(connection: &Connection, id: &str, color: Option<&str>) -> Result<(), String> {
    if color.is_some_and(|c| !is_color(c)) {
        return Err(t("native.folders.invalid"));
    }
    connection
        .execute(
            "UPDATE folders SET color = ?2 WHERE id = ?1",
            params![id, color],
        )
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// A conversation of the folder as its home lists it: when it last changed and the start of its last message
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FolderConversation {
    id: String,
    updated_at: i64,
    last_role: Option<String>,
    last_text: Option<String>,
}

/// A file attached in one of its conversations
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FolderFile {
    id: String,
    conversation_id: String,
    name: String,
    kind: Option<String>,
    mime_type: Option<String>,
    /// A web page read from a pasted link
    page: bool,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct FolderOverview {
    conversations: Vec<FolderConversation>,
    files: Vec<FolderFile>,
}

/// What the home shows is a line: the rest of a long message never leaves the database
const LAST_TEXT_CHARS: usize = 400;
/// More than the home lists; enough to say how many there are
const MAX_FILES: i64 = 200;

/// The role and the start of a conversation's last message, as the home shows them
pub fn last_message(data: &Value) -> (Option<String>, Option<String>) {
    let last = data
        .get("messages")
        .and_then(Value::as_array)
        .and_then(|messages| messages.last());
    let text_of = |field: &str| last.and_then(|m| m.get(field)).and_then(Value::as_str);
    (
        text_of("role").map(str::to_string),
        text_of("content").map(|text| text.chars().take(LAST_TEXT_CHARS).collect()),
    )
}

/// Fills the last message of the conversations saved before it had its columns. A damaged row is left without.
pub fn list_existing(connection: &Connection) -> rusqlite::Result<()> {
    let rows: Vec<(String, String)> = {
        let mut statement = connection.prepare("SELECT id, data FROM conversations")?;
        let rows = statement.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    let mut update = connection
        .prepare("UPDATE conversations SET last_role = ?2, last_text = ?3 WHERE id = ?1")?;
    for (id, raw) in rows {
        let Ok(data) = serde_json::from_str::<Value>(&raw) else {
            continue;
        };
        let (role, text) = last_message(&data);
        update.execute(params![id, role, text])?;
    }
    Ok(())
}

/// Read from the columns kept on save (last_message, attachments::LISTING_SCHEMA), never from the conversations
/// and files themselves
fn overview(connection: &Connection, folder_id: &str) -> rusqlite::Result<FolderOverview> {
    let mut statement = connection.prepare(
        "SELECT id, updated_at, last_role, last_text
         FROM conversations WHERE folder_id = ?1 ORDER BY updated_at DESC",
    )?;
    let conversations = statement
        .query_map(params![folder_id], |row| {
            Ok(FolderConversation {
                id: row.get(0)?,
                updated_at: row.get(1)?,
                last_role: row.get(2)?,
                last_text: row.get(3)?,
            })
        })?
        .collect::<rusqlite::Result<_>>()?;
    let mut statement = connection.prepare(
        "SELECT a.id, a.conversation_id, a.name, a.kind, a.mime_type, a.page
         FROM attachments a JOIN conversations c ON c.id = a.conversation_id
         WHERE c.folder_id = ?1 AND a.name IS NOT NULL AND NOT a.derived
         ORDER BY c.updated_at DESC LIMIT ?2",
    )?;
    let files = statement
        .query_map(params![folder_id, MAX_FILES], |row| {
            Ok(FolderFile {
                id: row.get(0)?,
                conversation_id: row.get(1)?,
                name: row.get(2)?,
                kind: row.get(3)?,
                mime_type: row.get(4)?,
                page: row.get(5)?,
            })
        })?
        .collect::<rusqlite::Result<_>>()?;
    Ok(FolderOverview {
        conversations,
        files,
    })
}

fn rename(connection: &Connection, id: &str, name: &str) -> Result<String, String> {
    let name = valid_name(connection, name, Some(id))?;
    connection
        .execute(
            "UPDATE folders SET name = ?2 WHERE id = ?1",
            params![id, name],
        )
        .map_err(|e| e.to_string())?;
    Ok(name)
}

/// Its conversations stay, back in the general list.
fn delete(connection: &Connection, id: &str) -> rusqlite::Result<()> {
    let transaction = connection.unchecked_transaction()?;
    transaction.execute(
        "UPDATE conversations SET folder_id = NULL WHERE folder_id = ?1",
        params![id],
    )?;
    transaction.execute("DELETE FROM folders WHERE id = ?1", params![id])?;
    transaction.commit()
}

/// Only the folder changes: like pinning, it doesn't move the conversation in the list nor mark it as edited.
fn move_conversation(
    connection: &Connection,
    conversation_id: &str,
    folder_id: Option<&str>,
) -> Result<(), String> {
    if let Some(folder_id) = folder_id {
        if !exists(connection, folder_id).map_err(|e| e.to_string())? {
            return Err(t("native.folders.gone"));
        }
    }
    connection
        .execute(
            "UPDATE conversations SET folder_id = ?2 WHERE id = ?1",
            params![conversation_id, folder_id],
        )
        .map(|_| ())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn list_folders(db: State<'_, Database>) -> Result<Vec<Folder>, String> {
    db.with(list)
}

#[tauri::command]
pub async fn create_folder(
    db: State<'_, Database>,
    id: String,
    name: String,
) -> Result<Folder, String> {
    db.try_with(|c| create(c, &id, &name))
}

/// Returns the name as stored (trimmed).
#[tauri::command]
pub async fn rename_folder(
    db: State<'_, Database>,
    id: String,
    name: String,
) -> Result<String, String> {
    db.try_with(|c| rename(c, &id, &name))
}

/// None takes the color away
#[tauri::command]
pub async fn set_folder_color(
    db: State<'_, Database>,
    id: String,
    color: Option<String>,
) -> Result<(), String> {
    db.try_with(|c| set_color(c, &id, color.as_deref()))
}

#[tauri::command]
pub async fn folder_overview(app: AppHandle, folder_id: String) -> Result<FolderOverview, String> {
    // On a connection of its own, off the async threads: listing a large folder doesn't hold up saving
    workspace::blocking(move || {
        let reader = Database::open_reader(&app)?;
        overview(&reader, &folder_id).map_err(to_message)
    })
    .await?
}

#[tauri::command]
pub async fn delete_folder(db: State<'_, Database>, id: String) -> Result<(), String> {
    db.with(|c| delete(c, &id))
}

#[tauri::command]
pub async fn set_conversation_folder(
    db: State<'_, Database>,
    id: String,
    folder_id: Option<String>,
) -> Result<(), String> {
    db.try_with(|c| move_conversation(c, &id, folder_id.as_deref()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn database() -> Connection {
        let connection = Connection::open_in_memory().unwrap();
        connection
            .execute_batch(
                "CREATE TABLE conversations (id TEXT PRIMARY KEY, title TEXT NOT NULL);
                 INSERT INTO conversations VALUES ('c1', 'Uno'), ('c2', 'Dos');",
            )
            .unwrap();
        connection.execute_batch(SCHEMA).unwrap();
        connection.execute_batch(COLOR_SCHEMA).unwrap();
        connection
    }

    fn folder_of(connection: &Connection, id: &str) -> Option<String> {
        connection
            .query_row(
                "SELECT folder_id FROM conversations WHERE id = ?1",
                params![id],
                |row| row.get(0),
            )
            .unwrap()
    }

    #[test]
    fn names_are_trimmed_limited_and_unique_ignoring_case_and_accents() {
        let db = database();
        assert_eq!(create(&db, "f1", "  Diseño ").unwrap().name, "Diseño");
        assert!(create(&db, "f2", "diseno").is_err());
        assert!(create(&db, "f2", "   ").is_err());
        assert!(create(&db, "f2", &"a".repeat(41)).is_err());
        assert!(create(&db, "f2", &"ñ".repeat(40)).is_ok());
        // Renaming to its own name with other casing is fine
        assert_eq!(rename(&db, "f1", "DISEÑO").unwrap(), "DISEÑO");
    }

    #[test]
    fn folds_names_as_the_interface_does_in_any_language() {
        assert_eq!(folded("  Ångström "), "angstrom");
        assert_eq!(folded("ā"), "a");
        // Ł has no accent to drop, only its case
        assert_eq!(folded("Łódź"), "łodz");
        assert_eq!(folded("Ελλάδα"), "ελλαδα");
        assert_eq!(folded("Tiếng Việt"), "tieng viet");
        // Kept whole when lowercasing would change its length, as the interface does
        assert_eq!(folded("İ"), "i");
        assert_eq!(folded("ß"), "ß");
        let db = database();
        create(&db, "f1", "Łódź").unwrap();
        assert!(create(&db, "f2", "łodz").is_err());
        assert!(create(&db, "f2", "lodz").is_ok());
    }

    #[test]
    fn rejects_ids_that_are_not_plain_tokens() {
        let db = database();
        assert!(create(&db, "../x", "A").is_err());
        assert!(create(&db, "", "A").is_err());
        assert!(create(&db, "8f3c-21ab", "A").is_ok());
    }

    #[test]
    fn deleting_a_folder_keeps_its_conversations() {
        let db = database();
        create(&db, "f1", "Trabajo").unwrap();
        move_conversation(&db, "c1", Some("f1")).unwrap();
        assert_eq!(folder_of(&db, "c1").as_deref(), Some("f1"));
        delete(&db, "f1").unwrap();
        assert_eq!(folder_of(&db, "c1"), None);
        let count: i64 = db
            .query_row("SELECT COUNT(*) FROM conversations", [], |row| row.get(0))
            .unwrap();
        assert_eq!(count, 2);
    }

    #[test]
    fn a_conversation_can_only_go_to_an_existing_folder() {
        let db = database();
        assert!(move_conversation(&db, "c1", Some("nope")).is_err());
        create(&db, "f1", "Trabajo").unwrap();
        move_conversation(&db, "c1", Some("f1")).unwrap();
        move_conversation(&db, "c1", None).unwrap();
        assert_eq!(folder_of(&db, "c1"), None);
    }

    #[test]
    fn a_folder_takes_one_of_the_known_colors_or_none() {
        let db = database();
        create(&db, "f1", "Ranas").unwrap();
        set_color(&db, "f1", Some("green")).unwrap();
        assert_eq!(list(&db).unwrap()[0].color.as_deref(), Some("green"));
        assert!(set_color(&db, "f1", Some("red; DROP TABLE folders")).is_err());
        set_color(&db, "f1", Some("#3A7bd5")).unwrap();
        assert_eq!(list(&db).unwrap()[0].color.as_deref(), Some("#3A7bd5"));
        assert!(set_color(&db, "f1", Some("#3a7bd")).is_err());
        assert!(set_color(&db, "f1", Some("#3a7bdz")).is_err());
        assert!(set_color(&db, "f1", Some("#3a7bd5\"")).is_err());
        set_color(&db, "f1", None).unwrap();
        assert_eq!(list(&db).unwrap()[0].color, None);
    }

    #[test]
    fn the_overview_has_each_conversations_date_and_last_message_and_the_attached_files() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            r#"CREATE TABLE conversations (id TEXT PRIMARY KEY, title TEXT NOT NULL, updated_at INTEGER NOT NULL, data TEXT);
               CREATE TABLE attachments (conversation_id TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL);"#,
        )
        .unwrap();
        db.execute_batch(SCHEMA).unwrap();
        db.execute_batch(COLOR_SCHEMA).unwrap();
        db.execute_batch(LAST_MESSAGE_SCHEMA).unwrap();
        db.execute_batch(crate::attachments::LISTING_SCHEMA)
            .unwrap();
        db.execute_batch(
            r#"INSERT INTO folders VALUES ('f1', 'Ranas', NULL);
               INSERT INTO conversations (id, title, updated_at, data, folder_id) VALUES
                 ('a', 'Canto', 100, '{"messages":[{"role":"user","content":"¿Por qué cantan?"},{"role":"assistant","content":"Para atraer pareja."}]}', 'f1'),
                 ('b', 'Rota', 200, 'no es json', 'f1'),
                 ('c', 'Fuera', 300, '{"messages":[]}', NULL);
               INSERT INTO attachments (conversation_id, id, data) VALUES
                 ('a', 'p1', '{"name":"Bioacústica.pdf","kind":"pdf","mimeType":"application/pdf"}'),
                 ('a', 't1', '{"name":"Transcripción.txt","kind":"text","transcriptOf":"au1"}'),
                 ('a', 'v2', '{"name":"Especies.xlsx","kind":"text","version":{"lineage":"x","number":2}}'),
                 ('a', 'w1', '{"name":"Guía","kind":"text","url":"https://example.com/ranas"}'),
                 ('c', 'o1', '{"name":"Otra.pdf","kind":"pdf"}');"#,
        )
        .unwrap();
        // As the upgrade fills them; a save fills them as it writes (storage tests)
        list_existing(&db).unwrap();
        crate::attachments::list_existing(&db).unwrap();
        let found = overview(&db, "f1").unwrap();
        assert_eq!(
            found.conversations,
            vec![
                FolderConversation {
                    id: "b".into(),
                    updated_at: 200,
                    last_role: None,
                    last_text: None
                },
                FolderConversation {
                    id: "a".into(),
                    updated_at: 100,
                    last_role: Some("assistant".into()),
                    last_text: Some("Para atraer pareja.".into()),
                },
            ]
        );
        let mut files = found.files;
        files.sort_by(|a, b| a.id.cmp(&b.id));
        assert_eq!(
            files,
            vec![
                FolderFile {
                    id: "p1".into(),
                    conversation_id: "a".into(),
                    name: "Bioacústica.pdf".into(),
                    kind: Some("pdf".into()),
                    mime_type: Some("application/pdf".into()),
                    page: false,
                },
                FolderFile {
                    id: "w1".into(),
                    conversation_id: "a".into(),
                    name: "Guía".into(),
                    kind: Some("text".into()),
                    mime_type: None,
                    page: true,
                },
            ]
        );
    }

    #[test]
    fn keeps_only_the_start_of_a_long_last_message() {
        let long = "ñ".repeat(1000);
        let data = serde_json::json!({ "messages": [{ "role": "user", "content": long }] });
        let (role, text) = last_message(&data);
        assert_eq!(role.as_deref(), Some("user"));
        assert_eq!(text.unwrap().chars().count(), LAST_TEXT_CHARS);
        assert_eq!(
            last_message(&serde_json::json!({ "messages": [] })),
            (None, None)
        );
    }
}
