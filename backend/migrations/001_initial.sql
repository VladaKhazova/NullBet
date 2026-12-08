CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE CHECK (email = lower(email)),
  nickname TEXT NOT NULL,
  nickname_search TEXT NOT NULL,
  avatar TEXT NOT NULL DEFAULT 'cloud',
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  play_restricted_at TIMESTAMPTZ,
  play_restriction_reason TEXT,
  version INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE auth_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id),
  csrf_token TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX auth_sessions_expiry_idx ON auth_sessions(expires_at);

CREATE TABLE wallets (
  user_id UUID PRIMARY KEY REFERENCES users(id),
  balance BIGINT NOT NULL DEFAULT 0 CHECK (balance BETWEEN 0 AND 9007199254740991)
);

CREATE TABLE game_settings (
  game TEXT PRIMARY KEY CHECK (game IN ('slots', 'roulette', 'mines', 'dice', 'sic-bo')),
  accepting_new_rounds BOOLEAN NOT NULL DEFAULT true,
  message TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 0
);
INSERT INTO game_settings(game) VALUES ('slots'), ('roulette'), ('mines'), ('dice'), ('sic-bo');

CREATE TABLE game_rounds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id),
  game TEXT NOT NULL REFERENCES game_settings(game),
  status TEXT NOT NULL CHECK (status IN ('active', 'won', 'lost', 'cashed_out')),
  stake BIGINT NOT NULL CHECK (stake BETWEEN 1 AND 10000),
  payout BIGINT NOT NULL DEFAULT 0 CHECK (payout >= 0),
  result JSONB NOT NULL DEFAULT '{}',
  rules_version TEXT NOT NULL DEFAULT '1',
  version INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  CHECK ((status = 'active') = (finished_at IS NULL)),
  CHECK (game = 'mines' OR status <> 'active')
);
CREATE INDEX game_rounds_user_idx ON game_rounds(user_id, created_at DESC, id);
CREATE INDEX game_rounds_game_idx ON game_rounds(game, created_at DESC);
CREATE UNIQUE INDEX one_active_mines_round ON game_rounds(user_id) WHERE game = 'mines' AND status = 'active';

CREATE TABLE mines_states (
  round_id UUID PRIMARY KEY REFERENCES game_rounds(id),
  mine_count INTEGER NOT NULL CHECK (mine_count BETWEEN 1 AND 24),
  mines INTEGER[] NOT NULL,
  opened INTEGER[] NOT NULL DEFAULT '{}',
  CHECK (cardinality(mines) = mine_count)
);

CREATE TABLE wallet_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id),
  round_id UUID REFERENCES game_rounds(id),
  kind TEXT NOT NULL CHECK (kind IN ('initial', 'stake', 'payout', 'admin_adjustment')),
  delta BIGINT NOT NULL,
  balance_before BIGINT NOT NULL CHECK (balance_before >= 0),
  balance_after BIGINT NOT NULL CHECK (balance_after BETWEEN 0 AND 9007199254740991),
  actor_id UUID REFERENCES users(id),
  reason TEXT,
  reverses_entry_id UUID UNIQUE REFERENCES wallet_entries(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (balance_after = balance_before + delta),
  CHECK (kind <> 'stake' OR delta < 0),
  CHECK (kind <> 'payout' OR delta >= 0),
  CHECK (kind <> 'admin_adjustment' OR (delta <> 0 AND actor_id IS NOT NULL AND reason IS NOT NULL))
);
CREATE UNIQUE INDEX one_initial_entry ON wallet_entries(user_id) WHERE kind = 'initial';
CREATE UNIQUE INDEX one_round_entry_kind ON wallet_entries(round_id, kind) WHERE round_id IS NOT NULL;
CREATE INDEX wallet_entries_user_idx ON wallet_entries(user_id, created_at DESC, id);

CREATE TABLE duels (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES users(id),
  game TEXT NOT NULL CHECK (game IN ('dice', 'sic-bo')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'finished')),
  current_player INTEGER NOT NULL DEFAULT 1 CHECK (current_player IN (1, 2)),
  phase TEXT NOT NULL DEFAULT 'ready' CHECK (phase IN ('ready', 'result')),
  version INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ
);
CREATE TABLE duel_players (
  duel_id UUID NOT NULL REFERENCES duels(id),
  seat INTEGER NOT NULL CHECK (seat IN (1, 2)),
  nickname TEXT NOT NULL,
  balance BIGINT NOT NULL DEFAULT 100 CHECK (balance BETWEEN 0 AND 9007199254740991),
  PRIMARY KEY (duel_id, seat)
);
CREATE TABLE duel_rounds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  duel_id UUID NOT NULL REFERENCES duels(id),
  number INTEGER NOT NULL,
  result JSONB NOT NULL,
  bets JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(duel_id, number)
);
CREATE INDEX duels_owner_idx ON duels(owner_id, created_at DESC);

CREATE TABLE processed_commands (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID NOT NULL REFERENCES users(id),
  operation TEXT NOT NULL,
  command_key UUID NOT NULL,
  payload_hash TEXT NOT NULL,
  response JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(actor_id, operation, command_key)
);

CREATE TABLE admin_audit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID NOT NULL REFERENCES users(id),
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  before JSONB NOT NULL,
  after JSONB NOT NULL,
  reason TEXT NOT NULL,
  request_id UUID NOT NULL,
  wallet_entry_id UUID REFERENCES wallet_entries(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX admin_audit_created_idx ON admin_audit_log(created_at DESC, id);
