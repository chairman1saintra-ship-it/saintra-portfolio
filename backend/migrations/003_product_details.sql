-- تفاصيل المنتج: الوصف الكامل، السنة، التقنيات، معرض الصور، والروابط (JSON)
ALTER TABLE products ADD COLUMN details TEXT NOT NULL DEFAULT '{}';
-- صور عامة يرفعها المشرف (معرض صور المنتجات)
CREATE TABLE IF NOT EXISTS media (
  id TEXT PRIMARY KEY,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
