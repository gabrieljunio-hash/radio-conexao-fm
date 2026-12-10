-- Conteúdo editorial das páginas de rádio. Só cria uma tabela nova; não altera dados existentes.
CREATE TABLE IF NOT EXISTS station_pages (
  station_id INTEGER PRIMARY KEY REFERENCES stations(id) ON DELETE CASCADE,
  long_text TEXT NOT NULL DEFAULT '',
  frequency TEXT NOT NULL DEFAULT '',
  schedule TEXT NOT NULL DEFAULT '',
  social_links TEXT NOT NULL DEFAULT '',
  source_notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'review', 'published')),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
