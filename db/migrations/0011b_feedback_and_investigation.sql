-- What people tell Veriqa about AI output, and what they have already checked.
ALTER TABLE assistant_messages ADD COLUMN feedback smallint CHECK (feedback IN (-1, 1));
ALTER TABLE failure_clusters ADD COLUMN investigation_done integer[] NOT NULL DEFAULT '{}';
