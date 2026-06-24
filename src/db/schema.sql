-- pgvector extension
CREATE EXTENSION IF NOT EXISTS vector;

-- One row per indexed repository
CREATE TABLE IF NOT EXISTS repositories (
  id            BIGSERIAL PRIMARY KEY,
  url           TEXT NOT NULL,
  owner         TEXT NOT NULL,
  name          TEXT NOT NULL,
  branch        TEXT NOT NULL DEFAULT 'main',
  sub_path      TEXT,
  commit_sha    TEXT,
  summary       TEXT,
  stacks        JSONB DEFAULT '[]',
  constructs    JSONB DEFAULT '[]',
  indexed_at    TIMESTAMPTZ DEFAULT now(),
  UNIQUE (url, branch, sub_path)
);

-- Chunked code + natural-language descriptions, each with an embedding.
-- This is the vector store the RAG retriever queries against.
CREATE TABLE IF NOT EXISTS chunks (
  id            BIGSERIAL PRIMARY KEY,
  repo_id       BIGINT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  file_path     TEXT NOT NULL,
  chunk_index   INT NOT NULL,
  content       TEXT NOT NULL,
  kind          TEXT NOT NULL DEFAULT 'code',  -- 'code' | 'resource' | 'summary'
  embedding     VECTOR(1024),
  metadata      JSONB DEFAULT '{}',
  created_at    TIMESTAMPTZ DEFAULT now()
);

-- Structured resource inventory extracted from the CDKTF code.
-- Used for drift detection and deterministic listing.
CREATE TABLE IF NOT EXISTS resources (
  id              BIGSERIAL PRIMARY KEY,
  repo_id         BIGINT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  logical_name    TEXT NOT NULL,
  resource_type   TEXT NOT NULL,            -- e.g. azurerm_virtual_network
  region          TEXT,
  resource_group  TEXT,
  properties      JSONB DEFAULT '{}',
  source_file     TEXT,
  created_at      TIMESTAMPTZ DEFAULT now()
);

-- Results of each drift detection run.
CREATE TABLE IF NOT EXISTS drift_runs (
  id            BIGSERIAL PRIMARY KEY,
  repo_id       BIGINT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  subscription  TEXT,
  total         INT DEFAULT 0,
  deployed      INT DEFAULT 0,
  pending       INT DEFAULT 0,
  drifted       INT DEFAULT 0,
  orphaned      INT DEFAULT 0,
  details       JSONB DEFAULT '[]',
  created_at    TIMESTAMPTZ DEFAULT now()
);

-- ANN index for fast cosine similarity search over chunk embeddings.
CREATE INDEX IF NOT EXISTS chunks_embedding_idx
  ON chunks USING hnsw (embedding vector_cosine_ops);

CREATE INDEX IF NOT EXISTS chunks_repo_idx ON chunks(repo_id);
CREATE INDEX IF NOT EXISTS resources_repo_idx ON resources(repo_id);
CREATE INDEX IF NOT EXISTS resources_type_idx ON resources(resource_type);
