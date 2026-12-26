use crate::domain::WorkspaceSnapshot;
use crate::infra::storage::WorkspaceRepository;
use std::sync::Mutex;

pub struct AppState {
    pub snapshot: Mutex<Option<WorkspaceSnapshot>>,
    pub repository: Box<dyn WorkspaceRepository>,
}

impl AppState {
    pub fn new(repository: Box<dyn WorkspaceRepository>) -> Self {
        let initial = repository.load().ok().flatten();
        Self {
            snapshot: Mutex::new(initial),
            repository,
        }
    }
}
