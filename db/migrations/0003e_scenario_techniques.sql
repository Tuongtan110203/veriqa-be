-- Phase 3e — Add ISTQB test design techniques to scenario_kind enum.
ALTER TYPE scenario_kind ADD VALUE IF NOT EXISTS 'decision_table';
ALTER TYPE scenario_kind ADD VALUE IF NOT EXISTS 'equivalence_partitioning';
ALTER TYPE scenario_kind ADD VALUE IF NOT EXISTS 'state_transition';
ALTER TYPE scenario_kind ADD VALUE IF NOT EXISTS 'error_guessing';
