use crate::domain::WorkspaceSnapshot;
use crate::infra::storage::WorkspaceRepository;
use std::sync::atomic::AtomicBool;
use std::sync::Mutex;

pub struct AppState {
    pub snapshot: Mutex<Option<WorkspaceSnapshot>>,
    pub repository: Box<dyn WorkspaceRepository>,
    pub close_to_tray: AtomicBool,
    pub tray_hint_shown: AtomicBool,
    pub pending_deep_link: Mutex<Option<String>>,
}

impl AppState {
    pub fn new(repository: Box<dyn WorkspaceRepository>) -> Self {
        let initial = repository.load().ok().flatten();
        Self {
            snapshot: Mutex::new(initial),
            repository,
            close_to_tray: AtomicBool::new(true),
            tray_hint_shown: AtomicBool::new(false),
            pending_deep_link: Mutex::new(None),
        }
    }
}
