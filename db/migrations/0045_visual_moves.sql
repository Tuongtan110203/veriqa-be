-- What a changed area is, measured from the pixels: 'moved' = the same content is found again a few pixels away
-- (move_x / move_y, positive = right / down), 'content' = something is different there.
-- Null = compared before this was measured.
ALTER TABLE visual_diff_regions
  ADD COLUMN IF NOT EXISTS change text CHECK (change IN ('moved', 'content')),
  ADD COLUMN IF NOT EXISTS move_x integer,
  ADD COLUMN IF NOT EXISTS move_y integer;

-- The screenshot a bug was reported from. The bug keeps its own copies of the pictures, so it outlives the screenshot.
ALTER TABLE bugs
  ADD COLUMN IF NOT EXISTS visual_snapshot_id uuid REFERENCES visual_snapshots(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS bugs_visual_snapshot_idx ON bugs(visual_snapshot_id);
