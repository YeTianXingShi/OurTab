package db

import (
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"time"

	"github.com/YeTianXingShi/OurTab/internal/config"
	"github.com/google/uuid"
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
	type TEXT NOT NULL CHECK(type IN ('expense', 'income', 'side_cost')),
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
	type TEXT NOT NULL CHECK(type IN ('expense', 'income', 'side_cost')),
	amount_cents INTEGER NOT NULL CHECK(amount_cents > 0),
	category_id TEXT NOT NULL REFERENCES categories(id),
	scope TEXT NOT NULL DEFAULT 'personal' CHECK(scope IN ('personal', 'shared')),
	occurred_on TEXT NOT NULL,
	note TEXT NOT NULL DEFAULT '',
	image_path TEXT NOT NULL DEFAULT '',
	recurring_rule_id TEXT REFERENCES recurring_rules(id) ON DELETE SET NULL,
	amortize_months INTEGER NOT NULL DEFAULT 1,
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

CREATE TABLE IF NOT EXISTS budget_snapshots (
	id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	cycle_start TEXT NOT NULL,
	cycle_end TEXT NOT NULL,
	cycle_start_day INTEGER NOT NULL DEFAULT 1,
	total_budget_cents INTEGER NOT NULL CHECK(total_budget_cents >= 0),
	category_budgets_json TEXT NOT NULL DEFAULT '[]',
	updated_at TEXT NOT NULL,
	UNIQUE(user_id, cycle_start)
);

CREATE INDEX IF NOT EXISTS idx_budget_snapshots_user_cycle ON budget_snapshots(user_id, cycle_start DESC);

CREATE TABLE IF NOT EXISTS recurring_rules (
	id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	title TEXT NOT NULL,
	type TEXT NOT NULL CHECK(type IN ('expense', 'income')),
	amount_cents INTEGER NOT NULL CHECK(amount_cents > 0),
	category_id TEXT NOT NULL REFERENCES categories(id),
	scope TEXT NOT NULL DEFAULT 'personal' CHECK(scope IN ('personal', 'shared')),
	day_of_month INTEGER NOT NULL CHECK(day_of_month BETWEEN 1 AND 31),
	frequency TEXT NOT NULL DEFAULT 'month',
	interval_value INTEGER NOT NULL DEFAULT 1,
	start_date TEXT NOT NULL DEFAULT '',
	end_date TEXT NOT NULL DEFAULT '',
	advance_days INTEGER NOT NULL DEFAULT 0,
	amortize_months INTEGER NOT NULL DEFAULT 1,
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

	// Fixed 3 side-business cost categories (system locked, excluded from living budget & living expense)
	{ID: "sc_procurement", Name: "采购成本", Type: "side_cost", Icon: "package", Color: "#C77D1F", SortOrder: 1, IsSystem: 1},
	{ID: "sc_server", Name: "服务器运维", Type: "side_cost", Icon: "hard-drives", Color: "#6E64B8", SortOrder: 2, IsSystem: 1},
	{ID: "sc_other", Name: "其他成本", Type: "side_cost", Icon: "receipt", Color: "#8B82A3", SortOrder: 3, IsSystem: 1},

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
	if err := s.ensureColumn("recurring_rules", "frequency", `ALTER TABLE recurring_rules ADD COLUMN frequency TEXT NOT NULL DEFAULT 'month'`); err != nil {
		return err
	}
	if err := s.ensureColumn("recurring_rules", "interval_value", `ALTER TABLE recurring_rules ADD COLUMN interval_value INTEGER NOT NULL DEFAULT 1`); err != nil {
		return err
	}
	if err := s.ensureColumn("recurring_rules", "start_date", `ALTER TABLE recurring_rules ADD COLUMN start_date TEXT NOT NULL DEFAULT ''`); err != nil {
		return err
	}
	if err := s.ensureColumn("recurring_rules", "end_date", `ALTER TABLE recurring_rules ADD COLUMN end_date TEXT NOT NULL DEFAULT ''`); err != nil {
		return err
	}
	if err := s.ensureColumn("recurring_rules", "advance_days", `ALTER TABLE recurring_rules ADD COLUMN advance_days INTEGER NOT NULL DEFAULT 0`); err != nil {
		return err
	}
	if err := s.ensureColumn("recurring_rules", "amortize_months", `ALTER TABLE recurring_rules ADD COLUMN amortize_months INTEGER NOT NULL DEFAULT 1`); err != nil {
		return err
	}
	if err := s.ensureColumn("transactions", "amortize_months", `ALTER TABLE transactions ADD COLUMN amortize_months INTEGER NOT NULL DEFAULT 1`); err != nil {
		return err
	}
	if err := s.ensureSideCostConstraints(); err != nil {
		return err
	}
	if _, err := s.DB.Exec(`CREATE INDEX IF NOT EXISTS idx_tx_amortize ON transactions(user_id, occurred_on) WHERE amortize_months > 1`); err != nil {
		return fmt.Errorf("create idx_tx_amortize: %w", err)
	}

	if err := s.backfillRecurringData(); err != nil {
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

	// Upsert all preset system categories (16 expense + 3 income + 3 side_cost) so both new and existing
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

	if err := s.backfillBudgetSnapshots(); err != nil {
		return err
	}

	return nil
}

// ensureSideCostConstraints upgrades legacy SQLite categories/transactions tables whose CHECK
// constraint only allowed ('expense', 'income') so they also accept 'side_cost'.
func (s *Store) ensureSideCostConstraints() error {
	var catSQL, txSQL string
	if err := s.DB.QueryRow(`SELECT COALESCE(sql, '') FROM sqlite_master WHERE type = 'table' AND name = 'categories'`).Scan(&catSQL); err != nil {
		return fmt.Errorf("inspect categories schema: %w", err)
	}
	if err := s.DB.QueryRow(`SELECT COALESCE(sql, '') FROM sqlite_master WHERE type = 'table' AND name = 'transactions'`).Scan(&txSQL); err != nil {
		return fmt.Errorf("inspect transactions schema: %w", err)
	}
	needCat := !strings.Contains(catSQL, "'side_cost'")
	needTx := !strings.Contains(txSQL, "'side_cost'")
	if !needCat && !needTx {
		return nil
	}

	if _, err := s.DB.Exec(`PRAGMA foreign_keys = OFF`); err != nil {
		return fmt.Errorf("disable foreign_keys for side_cost migration: %w", err)
	}
	defer func() {
		_, _ = s.DB.Exec(`PRAGMA foreign_keys = ON`)
	}()

	tx, err := s.DB.Begin()
	if err != nil {
		return fmt.Errorf("begin side_cost migration: %w", err)
	}
	defer tx.Rollback()

	if needCat {
		if _, err := tx.Exec(`
			CREATE TABLE categories_new (
				id TEXT PRIMARY KEY,
				name TEXT NOT NULL,
				type TEXT NOT NULL CHECK(type IN ('expense', 'income', 'side_cost')),
				icon TEXT NOT NULL DEFAULT 'tag',
				color TEXT NOT NULL DEFAULT '#D97757',
				sort_order INTEGER NOT NULL DEFAULT 0,
				is_system INTEGER NOT NULL DEFAULT 0,
				is_archived INTEGER NOT NULL DEFAULT 0
			);
			INSERT INTO categories_new (id, name, type, icon, color, sort_order, is_system, is_archived)
			SELECT id, name, type, icon, color, sort_order, is_system, is_archived FROM categories;
			DROP TABLE categories;
			ALTER TABLE categories_new RENAME TO categories;
		`); err != nil {
			return fmt.Errorf("rebuild categories table for side_cost: %w", err)
		}
	}

	if needTx {
		if _, err := tx.Exec(`
			CREATE TABLE transactions_new (
				id TEXT PRIMARY KEY,
				client_id TEXT UNIQUE,
				user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
				type TEXT NOT NULL CHECK(type IN ('expense', 'income', 'side_cost')),
				amount_cents INTEGER NOT NULL CHECK(amount_cents > 0),
				category_id TEXT NOT NULL REFERENCES categories(id),
				scope TEXT NOT NULL DEFAULT 'personal' CHECK(scope IN ('personal', 'shared')),
				occurred_on TEXT NOT NULL,
				note TEXT NOT NULL DEFAULT '',
				image_path TEXT NOT NULL DEFAULT '',
				recurring_rule_id TEXT REFERENCES recurring_rules(id) ON DELETE SET NULL,
				amortize_months INTEGER NOT NULL DEFAULT 1,
				created_at TEXT NOT NULL,
				updated_at TEXT NOT NULL
			);
			INSERT INTO transactions_new (
				id, client_id, user_id, type, amount_cents, category_id, scope,
				occurred_on, note, image_path, recurring_rule_id, amortize_months, created_at, updated_at
			)
			SELECT id, client_id, user_id, type, amount_cents, category_id, scope,
			       occurred_on, note, image_path, recurring_rule_id, COALESCE(amortize_months, 1), created_at, updated_at
			FROM transactions;
			DROP TABLE transactions;
			ALTER TABLE transactions_new RENAME TO transactions;
			CREATE INDEX IF NOT EXISTS idx_tx_user_date ON transactions(user_id, occurred_on DESC);
			CREATE INDEX IF NOT EXISTS idx_tx_date ON transactions(occurred_on DESC);
			CREATE INDEX IF NOT EXISTS idx_tx_category ON transactions(category_id);
			CREATE INDEX IF NOT EXISTS idx_tx_image_path ON transactions(image_path) WHERE image_path != '';
			CREATE INDEX IF NOT EXISTS idx_tx_recurring_rule ON transactions(recurring_rule_id) WHERE recurring_rule_id IS NOT NULL;
			CREATE INDEX IF NOT EXISTS idx_tx_budget_lookup ON transactions(user_id, type, category_id, occurred_on);
			CREATE INDEX IF NOT EXISTS idx_tx_amortize ON transactions(user_id, occurred_on) WHERE amortize_months > 1;
		`); err != nil {
			return fmt.Errorf("rebuild transactions table for side_cost: %w", err)
		}
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit side_cost migration: %w", err)
	}
	if _, err := s.DB.Exec(`PRAGMA foreign_keys = ON`); err != nil {
		return fmt.Errorf("re-enable foreign_keys after side_cost migration: %w", err)
	}
	rows, err := s.DB.Query(`PRAGMA foreign_key_check`)
	if err != nil {
		return fmt.Errorf("foreign_key_check after side_cost migration: %w", err)
	}
	defer rows.Close()
	if rows.Next() {
		return fmt.Errorf("foreign key violation detected after side_cost migration")
	}
	return nil
}

func clampedDateForYM(ym string, dayOfMonth int) (string, bool) {
	parsed, err := time.Parse("2006-01", ym)
	if err != nil {
		return "", false
	}
	maxDay := time.Date(parsed.Year(), parsed.Month()+1, 0, 0, 0, 0, 0, time.UTC).Day()
	d := dayOfMonth
	if d < 1 {
		d = 1
	}
	if d > maxDay {
		d = maxDay
	}
	return fmt.Sprintf("%04d-%02d-%02d", parsed.Year(), int(parsed.Month()), d), true
}

// backfillRecurringData migrates legacy monthly-only recurring_rules (missing start_date) and
// legacy YYYY-MM recurring_occurrences rows into YYYY-MM-DD occurrence keys without losing day_of_month anchor precision.
func (s *Store) backfillRecurringData() error {
	// 1. Backfill recurring_rules.start_date for legacy rows
	rows, err := s.DB.Query(`
		SELECT id, day_of_month, COALESCE(start_ym, ''), created_at
		FROM recurring_rules
		WHERE start_date = ''
	`)
	if err != nil {
		return fmt.Errorf("query legacy recurring rules: %w", err)
	}
	type legacyRule struct {
		id         string
		dayOfMonth int
		startYM    string
		createdAt  string
	}
	var legacyRules []legacyRule
	for rows.Next() {
		var r legacyRule
		if err := rows.Scan(&r.id, &r.dayOfMonth, &r.startYM, &r.createdAt); err != nil {
			rows.Close()
			return fmt.Errorf("scan legacy recurring rule: %w", err)
		}
		legacyRules = append(legacyRules, r)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return fmt.Errorf("iterate legacy recurring rules: %w", err)
	}
	rows.Close()

	fallbackYM := time.Now().UTC().Format("2006-01")
	for _, r := range legacyRules {
		ym := r.startYM
		if len(ym) != 7 && len(r.createdAt) >= 7 {
			ym = r.createdAt[:7]
		}
		startDate, ok := clampedDateForYM(ym, r.dayOfMonth)
		if !ok {
			startDate, _ = clampedDateForYM(fallbackYM, r.dayOfMonth)
		}
		if _, err := s.DB.Exec(`
			UPDATE recurring_rules
			SET start_date = ?,
			    frequency = CASE WHEN frequency = '' THEN 'month' ELSE frequency END,
			    interval_value = CASE WHEN interval_value < 1 THEN 1 ELSE interval_value END
			WHERE id = ?
		`, startDate, r.id); err != nil {
			return fmt.Errorf("backfill recurring rule %s: %w", r.id, err)
		}
	}

	// 2. Normalize legacy 7-char YYYY-MM recurring_occurrences rows into YYYY-MM-DD keys
	occRows, err := s.DB.Query(`
		SELECT o.id, o.rule_id, o.period_ym, r.day_of_month
		FROM recurring_occurrences o
		JOIN recurring_rules r ON r.id = o.rule_id
		WHERE length(o.period_ym) = 7
	`)
	if err != nil {
		return fmt.Errorf("query legacy recurring occurrences: %w", err)
	}
	type legacyOcc struct {
		id         string
		ruleID     string
		periodYM   string
		dayOfMonth int
	}
	var legacyOccs []legacyOcc
	for occRows.Next() {
		var o legacyOcc
		if err := occRows.Scan(&o.id, &o.ruleID, &o.periodYM, &o.dayOfMonth); err != nil {
			occRows.Close()
			return fmt.Errorf("scan legacy recurring occurrence: %w", err)
		}
		legacyOccs = append(legacyOccs, o)
	}
	if err := occRows.Err(); err != nil {
		occRows.Close()
		return fmt.Errorf("iterate legacy recurring occurrences: %w", err)
	}
	occRows.Close()

	for _, o := range legacyOccs {
		dueKey, ok := clampedDateForYM(o.periodYM, o.dayOfMonth)
		if !ok {
			continue
		}
		var exists int
		if err := s.DB.QueryRow(`SELECT COUNT(*) FROM recurring_occurrences WHERE rule_id = ? AND period_ym = ?`, o.ruleID, dueKey).Scan(&exists); err != nil {
			return fmt.Errorf("check recurring occurrence conflict %s: %w", o.id, err)
		}
		if exists > 0 {
			if _, err := s.DB.Exec(`DELETE FROM recurring_occurrences WHERE id = ?`, o.id); err != nil {
				return fmt.Errorf("dedupe legacy recurring occurrence %s: %w", o.id, err)
			}
			continue
		}
		if _, err := s.DB.Exec(`UPDATE recurring_occurrences SET period_ym = ? WHERE id = ?`, dueKey, o.id); err != nil {
			return fmt.Errorf("normalize recurring occurrence %s: %w", o.id, err)
		}
	}

	return nil
}

type snapshotCatEntry struct {
	CategoryID  string `json:"categoryId"`
	BudgetCents int64  `json:"budgetCents"`
}

func migrationBusinessNow() time.Time {
	tzEnv := strings.TrimSpace(os.Getenv("APP_TIMEZONE"))
	if tzEnv == "" {
		tzEnv = strings.TrimSpace(os.Getenv("TZ"))
	}
	_, loc := config.LoadLocation(tzEnv)
	return time.Now().In(loc)
}

func computeCycleBounds(ref time.Time, startDay int) (string, string, int) {
	if startDay < 1 {
		startDay = 1
	}
	if startDay > 28 {
		startDay = 28
	}
	loc := ref.Location()
	y, m, d := ref.Date()
	var start time.Time
	if d >= startDay {
		start = time.Date(y, m, startDay, 0, 0, 0, 0, loc)
	} else {
		start = time.Date(y, m-1, startDay, 0, 0, 0, 0, loc)
	}
	end := time.Date(start.Year(), start.Month()+1, startDay, 0, 0, 0, 0, loc).AddDate(0, 0, -1)
	return start.Format("2006-01-02"), end.Format("2006-01-02"), startDay
}

// backfillBudgetSnapshots seeds a current-cycle snapshot for existing deployments whose users
// already configured budgets prior to the budget_snapshots table being introduced.
func (s *Store) backfillBudgetSnapshots() error {
	rows, err := s.DB.Query(`
		SELECT u.id, u.cycle_start_day
		FROM users u
		WHERE EXISTS (SELECT 1 FROM budgets b WHERE b.user_id = u.id)
		  AND NOT EXISTS (SELECT 1 FROM budget_snapshots bs WHERE bs.user_id = u.id)
	`)
	if err != nil {
		return fmt.Errorf("query users for budget snapshot backfill: %w", err)
	}
	type userRow struct {
		id            string
		cycleStartDay int
	}
	var users []userRow
	for rows.Next() {
		var u userRow
		if err := rows.Scan(&u.id, &u.cycleStartDay); err != nil {
			rows.Close()
			return fmt.Errorf("scan user for budget snapshot backfill: %w", err)
		}
		users = append(users, u)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return fmt.Errorf("iterate users for budget snapshot backfill: %w", err)
	}
	rows.Close()

	if len(users) == 0 {
		return nil
	}

	nowLocal := migrationBusinessNow()
	nowUTC := time.Now().UTC().Format(time.RFC3339)

	for _, u := range users {
		bRows, err := s.DB.Query(`
			SELECT category_id, amount_cents, updated_at
			FROM budgets
			WHERE user_id = ?
		`, u.id)
		if err != nil {
			return fmt.Errorf("query user budgets for backfill %s: %w", u.id, err)
		}
		var totalCents int64
		var budgetUpdatedAt string
		catEntries := make([]snapshotCatEntry, 0)
		for bRows.Next() {
			var catID, rowUpdatedAt string
			var amt int64
			if err := bRows.Scan(&catID, &amt, &rowUpdatedAt); err != nil {
				bRows.Close()
				return fmt.Errorf("scan user budget for backfill %s: %w", u.id, err)
			}
			if catID == "" {
				totalCents = amt
				if rowUpdatedAt != "" {
					budgetUpdatedAt = rowUpdatedAt
				}
			} else if amt > 0 {
				catEntries = append(catEntries, snapshotCatEntry{
					CategoryID:  catID,
					BudgetCents: amt,
				})
				if budgetUpdatedAt == "" && rowUpdatedAt != "" {
					budgetUpdatedAt = rowUpdatedAt
				}
			}
		}
		if err := bRows.Err(); err != nil {
			bRows.Close()
			return fmt.Errorf("iterate user budgets for backfill %s: %w", u.id, err)
		}
		bRows.Close()

		catJSON, err := json.Marshal(catEntries)
		if err != nil {
			return fmt.Errorf("marshal category budgets for backfill %s: %w", u.id, err)
		}
		anchorTime := nowLocal
		if budgetUpdatedAt != "" {
			if parsed, err := time.Parse(time.RFC3339, budgetUpdatedAt); err == nil {
				localParsed := parsed.In(nowLocal.Location())
				if !localParsed.After(nowLocal) {
					anchorTime = localParsed
				}
			}
		}
		cycleStart, cycleEnd, cycleDay := computeCycleBounds(anchorTime, u.cycleStartDay)
		if _, err := s.DB.Exec(`
			INSERT OR IGNORE INTO budget_snapshots (
				id, user_id, cycle_start, cycle_end, cycle_start_day,
				total_budget_cents, category_budgets_json, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
		`, uuid.NewString(), u.id, cycleStart, cycleEnd, cycleDay, totalCents, string(catJSON), nowUTC); err != nil {
			return fmt.Errorf("insert backfilled budget snapshot %s: %w", u.id, err)
		}
	}

	return nil
}

