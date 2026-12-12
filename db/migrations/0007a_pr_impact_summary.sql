-- Phase 7 — a short written summary of the analysis (from the AI refinement) and who asked for it
ALTER TABLE pr_impact_analyses
  ADD COLUMN summary     text,
  ADD COLUMN analyzed_by uuid REFERENCES users(id) ON DELETE SET NULL;
