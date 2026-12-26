use serde::Serialize;
use std::fmt;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppError {
    pub code: String,
    pub message: String,
}

impl AppError {
    pub fn storage(msg: impl Into<String>) -> Self {
        Self {
            code: "STORAGE_ERROR".to_string(),
            message: msg.into(),
        }
    }

    pub fn state_lock(msg: impl Into<String>) -> Self {
        Self {
            code: "STATE_LOCK_ERROR".to_string(),
            message: msg.into(),
        }
    }
}

impl fmt::Display for AppError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "[{}] {}", self.code, self.message)
    }
}

impl std::error::Error for AppError {}
