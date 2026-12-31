package db

import (
	"fmt"
	"strings"
)

const schemaSQL = `
CREATE TABLE IF NOT EXISTS app_settings (
	key TEXT PRIMARY KEY,
	value TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
	id TEXT PRIMARY KEY,
	username TEXT NOT NULL UNIQUE,
	display_name TEXT NOT NULL,
	password_hash TEXT NOT NULL,
	avatar TEXT NOT NULL DEFAULT '🍑',
	cycle_start_day INTEGER NOT NULL DEFAULT 1,
	token_version INTEGER NOT NULL DEFAULT 1,
	created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS categories (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL,
	type TEXT NOT NULL CHECK(type IN ('expense', 'income')),
	icon TEXT NOT NULL DEFAULT 'tag',
	color TEXT NOT NULL DEFAULT '#D97757',
	sort_order INTEGER NOT NULL DEFAULT 0,
	is_system INTEGER NOT NULL DEFAULT 0,
	is_archived INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS transactions (
	id TEXT PRIMARY KEY,
	client_id TEXT UNIQUE,
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	type TEXT NOT NULL CHECK(type IN ('expense', 'income')),
	amount_cents INTEGER NOT NULL CHECK(amount_cents > 0),
	category_id TEXT NOT NULL REFERENCES categories(id),
	scope TEXT NOT NULL DEFAULT 'personal' CHECK(scope IN ('personal', 'shared')),
	occurred_on TEXT NOT NULL,
	note TEXT NOT NULL DEFAULT '',
	image_path TEXT NOT NULL DEFAULT '',
	recurring_rule_id TEXT REFERENCES recurring_rules(id) ON DELETE SET NULL,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tx_user_date ON transactions(user_id, occurred_on DESC);
CREATE INDEX IF NOT EXISTS idx_tx_date ON transactions(occurred_on DESC);
CREATE INDEX IF NOT EXISTS idx_tx_category ON transactions(category_id);
CREATE INDEX IF NOT EXISTS idx_tx_image_path ON transactions(image_path) WHERE image_path != '';
CREATE INDEX IF NOT EXISTS idx_tx_recurring_rule ON transactions(recurring_rule_id) WHERE recurring_rule_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_tx_budget_lookup ON transactions(user_id, type, category_id, occurred_on);

CREATE TABLE IF NOT EXISTS uploads (
	filename TEXT PRIMARY KEY,
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_uploads_user ON uploads(user_id);

CREATE TABLE IF NOT EXISTS budgets (
	id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	category_id TEXT NOT NULL DEFAULT '',
	amount_cents INTEGER NOT NULL CHECK(amount_cents >= 0),
	updated_at TEXT NOT NULL,
	UNIQUE(user_id, category_id)
);

CREATE TABLE IF NOT EXISTS recurring_rules (
	id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	title TEXT NOT NULL,
	type TEXT NOT NULL CHECK(type IN ('expense', 'income')),
	amount_cents INTEGER NOT NULL CHECK(amount_cents > 0),
	category_id TEXT NOT NULL REFERENCES categories(id),
	scope TEXT NOT NULL DEFAULT 'personal' CHECK(scope IN ('personal', 'shared')),
	day_of_month INTEGER NOT NULL CHECK(day_of_month BETWEEN 1 AND 31),
	note TEXT NOT NULL DEFAULT '',
	active INTEGER NOT NULL DEFAULT 1,
	start_ym TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_recurring_user_active ON recurring_rules(user_id, active);

CREATE TABLE IF NOT EXISTS recurring_occurrences (
	id TEXT PRIMARY KEY,
	rule_id TEXT NOT NULL REFERENCES recurring_rules(id) ON DELETE CASCADE,
	period_ym TEXT NOT NULL,
	status TEXT NOT NULL CHECK(status IN ('confirmed', 'skipped')),
	transaction_id TEXT REFERENCES transactions(id) ON DELETE SET NULL,
	acted_at TEXT NOT NULL,
	UNIQUE(rule_id, period_ym)
);

CREATE INDEX IF NOT EXISTS idx_recurring_occ_tx ON recurring_occurrences(transaction_id) WHERE transaction_id IS NOT NULL;
`

type seedCategory struct {
	ID        string
	Name      string
	Type      string
	Icon      string
	Color     string
	SortOrder int
	IsSystem  int
}

var defaultCategories = []seedCategory{
	// Fixed 3 income categories (system locked)
	{ID: "inc_salary", Name: "主职工资", Type: "income", Icon: "briefcase", Color: "#3D997D", SortOrder: 1, IsSystem: 1},
	{ID: "inc_fund", Name: "基金收入", Type: "income", Icon: "trending-up", Color: "#4A89B8", SortOrder: 2, IsSystem: 1},
	{ID: "inc_side", Name: "兼职收入", Type: "income", Icon: "sparkles", Color: "#C8943E", SortOrder: 3, IsSystem: 1},

	// Fixed 16 preset expense categories (system locked for unified icons & labels)
	{ID: "exp_food", Name: "餐饮", Type: "expense", Icon: "utensils", Color: "#D97757", SortOrder: 1, IsSystem: 1},
	{ID: "exp_drinks", Name: "饮品零食", Type: "expense", Icon: "coffee", Color: "#C88A4B", SortOrder: 2, IsSystem: 1},
	{ID: "exp_daily", Name: "日用", Type: "expense", Icon: "shopping-basket", Color: "#5F9B7E", SortOrder: 3, IsSystem: 1},
	{ID: "exp_housing", Name: "住房水电", Type: "expense", Icon: "home", Color: "#5B7FA6", SortOrder: 4, IsSystem: 1},
	{ID: "exp_transport", Name: "交通", Type: "expense", Icon: "train-front", Color: "#6C78B8", SortOrder: 5, IsSystem: 1},
	{ID: "exp_shopping", Name: "购物", Type: "expense", Icon: "shopping-bag", Color: "#C96A88", SortOrder: 6, IsSystem: 1},
	{ID: "exp_beauty", Name: "服饰美妆", Type: "expense", Icon: "shirt", Color: "#B56CC4", SortOrder: 7, IsSystem: 1},
	{ID: "exp_dating", Name: "约会娱乐", Type: "expense", Icon: "heart", Color: "#D9627D", SortOrder: 8, IsSystem: 1},
	{ID: "exp_digital", Name: "数码通讯", Type: "expense", Icon: "smartphone", Color: "#7C5CDB", SortOrder: 9, IsSystem: 1},
	{ID: "exp_health", Name: "医疗健康", Type: "expense", Icon: "stethoscope", Color: "#3E9B8C", SortOrder: 10, IsSystem: 1},
	{ID: "exp_fitness", Name: "运动健身", Type: "expense", Icon: "dumbbell", Color: "#4B9E75", SortOrder: 11, IsSystem: 1},
	{ID: "exp_pet", Name: "宠物", Type: "expense", Icon: "paw", Color: "#D18A56", SortOrder: 12, IsSystem: 1},
	{ID: "exp_travel", Name: "旅行", Type: "expense", Icon: "plane", Color: "#4A90C8", SortOrder: 13, IsSystem: 1},
	{ID: "exp_gift", Name: "人情", Type: "expense", Icon: "gift", Color: "#C4749E", SortOrder: 14, IsSystem: 1},
	{ID: "exp_study", Name: "学习", Type: "expense", Icon: "book-open", Color: "#8368C7", SortOrder: 15, IsSystem: 1},
	{ID: "exp_other", Name: "其他", Type: "expense", Icon: "tag", Color: "#8B82A3", SortOrder: 16, IsSystem: 1},
}

func (s *Store) ensureColumn(table, column, alterDDL string) error {
	rows, err := s.DB.Query(fmt.Sprintf(`PRAGMA table_info(%s)`, table))
	if err != nil {
		return fmt.Errorf("inspect table %s: %w", table, err)
	}
	defer rows.Close()

	found := false
	for rows.Next() {
		var cid int
		var name, colType string
		var notNull, pk int
		var dflt any
		if err := rows.Scan(&cid, &name, &colType, &notNull, &dflt, &pk); err != nil {
			return fmt.Errorf("scan table_info %s: %w", table, err)
		}
		if strings.EqualFold(name, column) {
			found = true
		}
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("iterate table_info %s: %w", table, err)
	}
	if found {
		return nil
	}
	if _, err := s.DB.Exec(alterDDL); err != nil {
		return fmt.Errorf("add column %s.%s: %w", table, column, err)
	}
	return nil
}

func (s *Store) migrate() error {
	if _, err := s.DB.Exec(schemaSQL); err != nil {
		return fmt.Errorf("apply schema: %w", err)
	}

	// Idempotent column migrations for existing deployments
	if err := s.ensureColumn("users", "token_version", `ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 1`); err != nil {
		return err
	}
	if err := s.ensureColumn("recurring_rules", "start_ym", `ALTER TABLE recurring_rules ADD COLUMN start_ym TEXT NOT NULL DEFAULT ''`); err != nil {
		return err
	}

	// Backfill uploads ownership table from existing transactions so legacy photos stay owned by their creator
	if _, err := s.DB.Exec(`
		INSERT OR IGNORE INTO uploads (filename, user_id, created_at)
		SELECT image_path, user_id, created_at
		FROM transactions
		WHERE image_path != ''
	`); err != nil {
		return fmt.Errorf("backfill uploads ownership: %w", err)
	}

	// Upsert all preset system categories (16 expense + 3 income) so both new and existing
	// deployments stay aligned on unified names, icons, colors, ordering, and system lock.
	for _, c := range defaultCategories {
		_, err := s.DB.Exec(
			`INSERT INTO categories (id, name, type, icon, color, sort_order, is_system, is_archived)
			 VALUES (?, ?, ?, ?, ?, ?, 1, 0)
			 ON CONFLICT(id) DO UPDATE SET
			   name = excluded.name,
			   type = excluded.type,
			   icon = excluded.icon,
			   color = excluded.color,
			   sort_order = excluded.sort_order,
			   is_system = 1,
			   is_archived = 0`,
			c.ID, c.Name, c.Type, c.Icon, c.Color, c.SortOrder,
		)
		if err != nil {
			return fmt.Errorf("seed category %s: %w", c.ID, err)
		}
	}

	return nil
}
