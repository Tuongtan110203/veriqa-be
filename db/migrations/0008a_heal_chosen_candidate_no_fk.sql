-- Phase 8 follow-up: drop the circular foreign key heal_events.chosen_candidate_id → heal_candidates.
-- It makes the generated Drizzle types of both tables circular (implicit any); the service keeps the id valid.

ALTER TABLE heal_events DROP CONSTRAINT heal_events_chosen_candidate_fk;
