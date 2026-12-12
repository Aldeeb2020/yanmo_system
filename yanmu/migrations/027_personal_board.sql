CREATE TABLE personal_board_cards (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN ('note', 'todo')),
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    items TEXT NOT NULL CHECK (json_valid(items) AND json_type(items) = 'array'),
    color TEXT NOT NULL CHECK (color IN ('sand', 'rose', 'mint', 'sky', 'lavender')),
    x INTEGER NOT NULL CHECK (x BETWEEN 0 AND 200000),
    y INTEGER NOT NULL CHECK (y BETWEEN 0 AND 200000),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX personal_board_cards_by_user ON personal_board_cards(user_id, created_at, id);
