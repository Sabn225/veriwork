-- =====================================================================================================================================
-- 0001  Wellchance finance engine: tables, typed columns, constraints and indexes
--
-- WHAT THIS IS
--   The relational form of the finance engine's collections (src/lib/finance/store.js). Each collection is one table:
--
--       id           the record id (primary key)
--       data         the whole record as the engine holds it (jsonb) - the single source of truth for a row
--       rev          optimistic-concurrency counter (UPDATE ... WHERE id = $1 AND rev = $2; bumped by a trigger)
--       recorded_at  when the DATABASE stored the row (never the business time; those live inside data)
--       <typed>      STORED GENERATED columns that copy fields out of data, so that they can be indexed, constrained and referenced.
--                    A generated column cannot drift from data, and a malformed record (a missing amount, 100.5 as money) is refused.
--
--   Money is bigint minor units (VND has no minor unit, so 5,000,000 VND is 5000000). There is no float, real, double or numeric
--   column anywhere in this schema.
--
-- WHAT THIS IS NOT
--   - It is not a payment provider, a bank account or an escrow arrangement. It records what the engine decided.
--   - User ids (employer_id, worker_id, actor ids) are opaque text: this repository has no users table yet. Add foreign keys to yours.
--   - The application's database adapter (the Postgres implementation of the store interface) is NOT part of this repository.
--
-- Rules that guard history (immutability, state machines, ledger posting rules, hash chains) are in 0002.
-- Read-only reconciliation views are in 0003. Optional least-privilege roles are in 0004.
-- =====================================================================================================================================

create schema if not exists finance;

create table if not exists finance.schema_migrations (
  version    text primary key,
  name       text not null,
  checksum   text not null,
  applied_at timestamptz not null default now()
);

-- Records carry ISO-8601 UTC timestamps as text ("2026-03-02T09:00:00.000Z"). This turns one into a timestamptz for columns that need
-- date arithmetic. It is only IMMUTABLE because it refuses anything that is not an explicit-UTC ISO string (no session time zone involved).
create function finance.iso_ts(t text) returns timestamptz
language sql immutable parallel safe
as $$
  select case when t ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,3})?Z$' then t::timestamptz else null end
$$;

-- Sum of a JSON array of whole numbers (a CHECK constraint cannot contain a subquery, but it can call a function).
create function finance.sum_ints(arr jsonb) returns bigint
language sql immutable parallel safe
as $$ select coalesce(sum(v::bigint), 0)::bigint from jsonb_array_elements_text(coalesce(arr, '[]'::jsonb)) v $$;

-- ---------------------------------------------------------------------------------------------------------------------------------
-- Projects and the money terms fixed when they are funded
-- ---------------------------------------------------------------------------------------------------------------------------------
create table finance.projects (
  id                    text primary key,
  data                  jsonb not null,
  rev                   integer not null default 1,
  recorded_at           timestamptz not null default now(),
  status                text   generated always as (data->>'status') stored not null,
  employer_id           text   generated always as (data->>'employerId') stored not null,
  currency              text   generated always as (data->>'currency') stored not null,
  talent_budget         bigint generated always as ((data->>'talentBudget')::bigint) stored not null,
  snapshot_id           text   generated always as (data->>'snapshotId') stored,
  payment_id            text   generated always as (data->>'paymentId') stored,
  funded_at             text   generated always as (data->>'fundedAt') stored,
  winner_participant_id text   generated always as (data->>'winnerParticipantId') stored,
  constraint projects_data_chk     check (jsonb_typeof(data) = 'object' and data->>'id' = id),
  constraint projects_status_chk   check (status in ('DRAFT','PENDING_FUNDING','FUNDED','OPEN','IN_PROGRESS','ROUND_1_REVIEW','ROUND_2_REVIEW','FINAL_DELIVERY','UNDER_DISPUTE','COMPLETED','CANCELLED')),
  constraint projects_currency_chk check (currency in ('VND','USD')),
  constraint projects_budget_chk   check (talent_budget between 0 and 1000000000000),
  constraint projects_funded_chk   check (status in ('DRAFT','PENDING_FUNDING','CANCELLED') or funded_at is not null)
);
create index projects_employer_idx on finance.projects (employer_id);
create index projects_status_idx   on finance.projects (status);

-- The price quoted to the employer and the three round pools. Once funded, the money terms can never change (0002 enforces it):
-- an admin who edits the fee settings tomorrow cannot touch a project that was funded yesterday.
create table finance.snapshots (
  id                     text primary key,
  data                   jsonb not null,
  rev                    integer not null default 1,
  recorded_at            timestamptz not null default now(),
  project_id             text   generated always as (data->>'projectId') stored not null,
  status                 text   generated always as (data->>'status') stored not null,
  currency               text   generated always as (data->>'currency') stored not null,
  talent_budget          bigint generated always as ((data->>'talentBudget')::bigint) stored not null,
  fee_rate_bps           integer generated always as ((data->>'feeRateBps')::integer) stored not null,
  min_fee                bigint generated always as (coalesce((data->'feeRule'->>'minFee')::bigint, 0)) stored not null,
  platform_fee_amount    bigint generated always as ((data->>'platformFeeAmount')::bigint) stored not null,
  tax_bps                integer generated always as ((data->>'taxBps')::integer) stored not null,
  tax_amount             bigint generated always as ((data->>'taxAmount')::bigint) stored not null,
  processing_fee         bigint generated always as ((data->>'processingFee')::bigint) stored not null,
  employer_total_payable bigint generated always as ((data->>'employerTotalPayable')::bigint) stored not null,
  pool_1                 bigint generated always as ((data->'pools'->>0)::bigint) stored not null,
  pool_2                 bigint generated always as ((data->'pools'->>1)::bigint) stored not null,
  pool_3                 bigint generated always as ((data->'pools'->>2)::bigint) stored not null,
  round_bps_1            integer generated always as ((data->'roundBps'->>0)::integer) stored not null,
  round_bps_2            integer generated always as ((data->'roundBps'->>1)::integer) stored not null,
  round_bps_3            integer generated always as ((data->'roundBps'->>2)::integer) stored not null,
  max_participants       integer generated always as ((data->>'maxParticipants')::integer) stored not null,
  max_finalists          integer generated always as ((data->>'maxFinalists')::integer) stored not null,
  max_winners            integer generated always as ((data->>'maxWinners')::integer) stored not null,
  payout_policy_version  integer generated always as ((data->'policyVersions'->>'payout')::integer) stored not null,
  constraint snapshots_data_chk     check (jsonb_typeof(data) = 'object' and data->>'id' = id and jsonb_array_length(data->'pools') = 3 and jsonb_array_length(data->'roundBps') = 3),
  constraint snapshots_status_chk   check (status in ('QUOTED','FUNDED','VOID')),
  constraint snapshots_currency_chk check (currency in ('VND','USD')),
  constraint snapshots_amounts_chk  check (least(talent_budget, platform_fee_amount, tax_amount, processing_fee, employer_total_payable, pool_1, pool_2, pool_3) >= 0
                                           and greatest(talent_budget, platform_fee_amount, tax_amount, processing_fee, employer_total_payable) <= 1000000000000),
  -- the worker budget is never reduced by a fee: the employer pays budget + fee + tax + processing, and the pools add up to the budget exactly
  constraint snapshots_total_chk    check (employer_total_payable = talent_budget + platform_fee_amount + tax_amount + processing_fee),
  constraint snapshots_pools_chk    check (pool_1 + pool_2 + pool_3 = talent_budget),
  constraint snapshots_rounds_chk   check (round_bps_1 + round_bps_2 + round_bps_3 = 10000 and least(round_bps_1, round_bps_2, round_bps_3) >= 0),
  -- rounds 1 and 2 are floor(budget x share); round 3 takes the remainder, so no unit of the budget is lost to rounding
  constraint snapshots_floor_chk    check (pool_1 = (talent_budget * round_bps_1) / 10000 and pool_2 = (talent_budget * round_bps_2) / 10000),
  -- fee = max(round-half-up(budget x rate), minimum fee) when there is a budget; tax is round-half-up on the fee
  constraint snapshots_fee_chk      check (fee_rate_bps between 0 and 10000
                                           and platform_fee_amount = case when talent_budget > 0 then greatest((talent_budget * fee_rate_bps + 5000) / 10000, min_fee) else 0 end),
  constraint snapshots_tax_chk      check (tax_bps between 0 and 10000 and tax_amount = (platform_fee_amount * tax_bps + 5000) / 10000),
  -- the structure of the competition: at most 5 participants, 2 finalists and 1 winner
  constraint snapshots_shape_chk    check (max_participants between 1 and 5 and max_finalists between 1 and 2 and max_finalists <= max_participants and max_winners = 1),
  constraint snapshots_project_fk   foreign key (project_id) references finance.projects (id)
);
create index snapshots_project_idx on finance.snapshots (project_id);
-- only one snapshot per project can be the funded one
create unique index snapshots_one_funded_per_project on finance.snapshots (project_id) where status = 'FUNDED';

alter table finance.projects
  add constraint projects_snapshot_fk foreign key (snapshot_id) references finance.snapshots (id) deferrable initially deferred;

create table finance.rounds (
  id               text primary key,
  data             jsonb not null,
  rev              integer not null default 1,
  recorded_at      timestamptz not null default now(),
  project_id       text    generated always as (data->>'projectId') stored not null,
  round            integer generated always as ((data->>'round')::integer) stored not null,
  status           text    generated always as (data->>'status') stored not null,
  pool_amount      bigint  generated always as ((data->>'poolAmount')::bigint) stored not null,
  bps              integer generated always as ((data->>'bps')::integer) stored not null,
  allocated_amount bigint  generated always as ((data->>'allocatedAmount')::bigint) stored,
  constraint rounds_data_chk   check (jsonb_typeof(data) = 'object' and data->>'id' = id),
  constraint rounds_round_chk  check (round between 1 and 3),
  constraint rounds_status_chk check (status in ('NOT_STARTED','OPEN','SUBMISSION_CLOSED','UNDER_REVIEW','APPROVED','PAYOUT_PENDING','PAYOUT_PROCESSING','PAID','DISPUTED','CANCELLED')),
  constraint rounds_pool_chk   check (pool_amount between 0 and 1000000000000 and bps between 0 and 10000),
  constraint rounds_alloc_chk  check (allocated_amount is null or allocated_amount between 0 and pool_amount),
  constraint rounds_project_fk foreign key (project_id) references finance.projects (id),
  constraint rounds_unique     unique (project_id, round)
);

-- ---------------------------------------------------------------------------------------------------------------------------------
-- People in a project, what they handed in, and how it was judged
-- ---------------------------------------------------------------------------------------------------------------------------------
create table finance.participants (
  id          text primary key,
  data        jsonb not null,
  rev         integer not null default 1,
  recorded_at timestamptz not null default now(),
  project_id  text generated always as (data->>'projectId') stored not null,
  worker_id   text generated always as (data->>'workerId') stored not null,
  status      text generated always as (data->>'status') stored not null,
  constraint participants_data_chk   check (jsonb_typeof(data) = 'object' and data->>'id' = id),
  constraint participants_status_chk check (status in ('APPLIED','ACCEPTED','DECLINED','WITHDRAWN','FINALIST','ELIMINATED','WINNER','FAILED_DELIVERY')),
  constraint participants_project_fk foreign key (project_id) references finance.projects (id),
  -- one application per worker per project (and applying is free: no fee column exists anywhere on this table)
  constraint participants_project_worker unique (project_id, worker_id)
);
create index participants_worker_idx on finance.participants (worker_id);
-- at most one winner per project
create unique index participants_one_winner on finance.participants (project_id) where status = 'WINNER';

create table finance.submissions (
  id             text primary key,
  data           jsonb not null,
  rev            integer not null default 1,
  recorded_at    timestamptz not null default now(),
  project_id     text    generated always as (data->>'projectId') stored not null,
  participant_id text    generated always as (data->>'participantId') stored not null,
  worker_id      text    generated always as (data->>'workerId') stored not null,
  round          integer generated always as ((data->>'round')::integer) stored not null,
  version        integer generated always as ((data->>'version')::integer) stored not null,
  status         text    generated always as (data->>'status') stored not null,
  content_hash   text    generated always as (data->>'contentHash') stored not null,
  constraint submissions_data_chk   check (jsonb_typeof(data) = 'object' and data->>'id' = id),
  constraint submissions_round_chk  check (round between 1 and 3 and version >= 1),
  constraint submissions_status_chk check (status in ('SUBMITTED','VALID','INVALID','REVISION_REQUESTED','SUPERSEDED')),
  constraint submissions_hash_chk   check (content_hash ~ '^[0-9a-f]{64}$'),
  constraint submissions_project_fk     foreign key (project_id) references finance.projects (id),
  constraint submissions_participant_fk foreign key (participant_id) references finance.participants (id),
  constraint submissions_version_unique unique (participant_id, round, version)
);
create index submissions_project_round_idx on finance.submissions (project_id, round);

-- Evaluations are append-only: a decision is changed by a newer evaluation, never by editing the old one.
create table finance.evaluations (
  id             text primary key,
  data           jsonb not null,
  rev            integer not null default 1,
  recorded_at    timestamptz not null default now(),
  seq            bigint  generated always as ((data->>'seq')::bigint) stored not null,
  project_id     text    generated always as (data->>'projectId') stored not null,
  round          integer generated always as ((data->>'round')::integer) stored not null,
  submission_id  text    generated always as (data->>'submissionId') stored not null,
  participant_id text    generated always as (data->>'participantId') stored not null,
  worker_id      text    generated always as (data->>'workerId') stored not null,
  evaluator_id   text    generated always as (data->>'evaluatorId') stored not null,
  result         text    generated always as (data->>'result') stored not null,
  submission_hash text   generated always as (data->>'submissionHash') stored not null,
  constraint evaluations_data_chk   check (jsonb_typeof(data) = 'object' and data->>'id' = id),
  constraint evaluations_round_chk  check (round between 1 and 3),
  constraint evaluations_hash_chk   check (submission_hash ~ '^[0-9a-f]{64}$'),
  constraint evaluations_seq_unique unique (seq),
  constraint evaluations_submission_fk  foreign key (submission_id) references finance.submissions (id),
  constraint evaluations_participant_fk foreign key (participant_id) references finance.participants (id)
);
create index evaluations_submission_idx on finance.evaluations (submission_id);

-- ---------------------------------------------------------------------------------------------------------------------------------
-- What each worker earned, and the attempts to pay it
-- ---------------------------------------------------------------------------------------------------------------------------------
-- An allocation is money a worker HAS EARNED for one round. Its amount can never change after it is written.
create table finance.allocations (
  id             text primary key,
  data           jsonb not null,
  rev            integer not null default 1,
  recorded_at    timestamptz not null default now(),
  project_id     text    generated always as (data->>'projectId') stored not null,
  round          integer generated always as ((data->>'round')::integer) stored not null,
  participant_id text    generated always as (data->>'participantId') stored not null,
  worker_id      text    generated always as (data->>'workerId') stored not null,
  submission_id  text    generated always as (data->>'submissionId') stored,
  evaluation_id  text    generated always as (data->>'evaluationId') stored,
  amount         bigint  generated always as ((data->>'amount')::bigint) stored not null,
  currency       text    generated always as (data->>'currency') stored not null,
  kind           text    generated always as (data->>'kind') stored not null,
  status         text    generated always as (data->>'status') stored not null,
  payout_id      text    generated always as (data->>'payoutId') stored,
  constraint allocations_data_chk     check (jsonb_typeof(data) = 'object' and data->>'id' = id),
  constraint allocations_round_chk    check (round between 1 and 3),
  constraint allocations_amount_chk   check (amount between 1 and 1000000000000),
  constraint allocations_currency_chk check (currency in ('VND','USD')),
  constraint allocations_status_chk   check (status in ('ALLOCATED','PAID','SUPERSEDED')),
  constraint allocations_project_fk     foreign key (project_id) references finance.projects (id),
  constraint allocations_participant_fk foreign key (participant_id) references finance.participants (id),
  constraint allocations_submission_fk  foreign key (submission_id) references finance.submissions (id),
  constraint allocations_evaluation_fk  foreign key (evaluation_id) references finance.evaluations (id),
  constraint allocations_unique         unique (participant_id, round, kind)
);
create index allocations_project_round_idx on finance.allocations (project_id, round);
create index allocations_worker_idx on finance.allocations (worker_id);

create table finance.destinations (
  id          text primary key,
  data        jsonb not null,
  rev         integer not null default 1,
  recorded_at timestamptz not null default now(),
  worker_id   text    generated always as (data->>'workerId') stored not null,
  status      text    generated always as (data->>'status') stored not null,
  active      boolean generated always as ((data->>'active')::boolean) stored not null,
  last4       text    generated always as (data->>'last4') stored not null,
  ciphertext  text    generated always as (data->>'ciphertext') stored not null,
  fingerprint text    generated always as (data->>'fingerprint') stored not null,
  eligible_at timestamptz generated always as (finance.iso_ts(data->>'eligibleAt')) stored,
  constraint destinations_data_chk   check (jsonb_typeof(data) = 'object' and data->>'id' = id),
  constraint destinations_status_chk check (status in ('UNVERIFIED','VERIFIED','REJECTED')),
  -- the full account number is stored only as an authenticated ciphertext (envelope "v1."), never in the clear
  constraint destinations_cipher_chk check (ciphertext like 'v1.%' and ciphertext !~ '^v1\.[0-9 ]+$'),
  constraint destinations_last4_chk  check (char_length(last4) = 4),
  constraint destinations_fp_chk     check (fingerprint ~ '^[0-9a-f]{64}$'),
  constraint destinations_verified_chk check (status <> 'VERIFIED' or data->>'verifiedBy' is not null)
);
create index destinations_worker_idx on finance.destinations (worker_id);
create index destinations_fingerprint_idx on finance.destinations (fingerprint);
-- one live payout destination per worker; an older one is superseded, not edited
create unique index destinations_one_active_per_worker on finance.destinations (worker_id) where active;

-- One row per attempt to pay one allocation. A failed attempt stays as evidence; a retry is a new row.
create table finance.payouts (
  id                   text primary key,
  data                 jsonb not null,
  rev                  integer not null default 1,
  recorded_at          timestamptz not null default now(),
  allocation_id        text    generated always as (data->>'allocationId') stored not null,
  project_id           text    generated always as (data->>'projectId') stored not null,
  round                integer generated always as ((data->>'round')::integer) stored not null,
  worker_id            text    generated always as (data->>'workerId') stored not null,
  amount               bigint  generated always as ((data->>'amount')::bigint) stored not null,
  currency             text    generated always as (data->>'currency') stored not null,
  status               text    generated always as (data->>'status') stored not null,
  attempt              integer generated always as ((data->>'attempt')::integer) stored not null,
  idempotency_key      text    generated always as (data->>'idempotencyKey') stored,
  provider_id          text    generated always as (data->>'providerId') stored,
  provider_ref         text    generated always as (data->>'providerRef') stored,
  destination_id       text    generated always as (data->>'destinationId') stored,
  needs_reconciliation boolean generated always as (coalesce((data->>'needsReconciliation')::boolean, false)) stored not null,
  paid_at              text    generated always as (data->>'paidAt') stored,
  constraint payouts_data_chk     check (jsonb_typeof(data) = 'object' and data->>'id' = id),
  constraint payouts_round_chk    check (round between 1 and 3 and attempt >= 1),
  constraint payouts_amount_chk   check (amount between 1 and 1000000000000),
  constraint payouts_currency_chk check (currency in ('VND','USD')),
  constraint payouts_status_chk   check (status in ('PAYOUT_PENDING','PROCESSING','PAID','FAILED','DISPUTED')),
  -- a payout is "paid" only with a paid-at time; money in flight has a destination
  constraint payouts_paid_chk     check (status <> 'PAID' or paid_at is not null),
  constraint payouts_dest_chk     check (status not in ('PROCESSING','PAID') or destination_id is not null),
  constraint payouts_allocation_fk  foreign key (allocation_id) references finance.allocations (id),
  constraint payouts_project_fk     foreign key (project_id) references finance.projects (id),
  constraint payouts_destination_fk foreign key (destination_id) references finance.destinations (id),
  constraint payouts_attempt_unique unique (allocation_id, attempt)
);
create unique index payouts_idempotency on finance.payouts (idempotency_key) where idempotency_key is not null;
-- an allocation is paid exactly once: at most one attempt that is not failed
create unique index payouts_one_live_attempt on finance.payouts (allocation_id) where status <> 'FAILED';
create index payouts_worker_idx on finance.payouts (worker_id);
create index payouts_status_idx on finance.payouts (status);

alter table finance.allocations
  add constraint allocations_payout_fk foreign key (payout_id) references finance.payouts (id) deferrable initially deferred;

-- ---------------------------------------------------------------------------------------------------------------------------------
-- Policies (versioned and append-only: a new version is a new row)
-- ---------------------------------------------------------------------------------------------------------------------------------
create table finance.fee_policies (
  id             text primary key,
  data           jsonb not null,
  rev            integer not null default 1,
  recorded_at    timestamptz not null default now(),
  version        integer generated always as ((data->>'version')::integer) stored not null,
  kind           text    generated always as (data->>'kind') stored not null,
  rate_bps       integer generated always as ((data->>'rateBps')::integer) stored not null,
  min_fee        bigint  generated always as ((data->>'minFee')::bigint) stored not null,
  effective_from text    generated always as (data->>'effectiveFrom') stored not null,
  constraint fee_policies_data_chk check (jsonb_typeof(data) = 'object' and data->>'id' = id),
  constraint fee_policies_kind_chk check (kind in ('DEFAULT','CATEGORY','EMPLOYER','PROMO')),
  constraint fee_policies_rate_chk check (rate_bps between 0 and 10000 and min_fee between 0 and 1000000000000),
  constraint fee_policies_version  unique (version)
);

create table finance.payout_policies (
  id                    text primary key,
  data                  jsonb not null,
  rev                   integer not null default 1,
  recorded_at           timestamptz not null default now(),
  version               integer generated always as ((data->>'version')::integer) stored not null,
  round_bps_1           integer generated always as ((data->'roundBps'->>0)::integer) stored not null,
  round_bps_2           integer generated always as ((data->'roundBps'->>1)::integer) stored not null,
  round_bps_3           integer generated always as ((data->'roundBps'->>2)::integer) stored not null,
  min_round_bps         integer generated always as ((data->>'minRoundBps')::integer) stored not null,
  min_round3_bps        integer generated always as ((data->>'minRound3Bps')::integer) stored not null,
  max_participants      integer generated always as ((data->>'maxParticipants')::integer) stored not null,
  max_finalists         integer generated always as ((data->>'maxFinalists')::integer) stored not null,
  max_winners           integer generated always as ((data->>'maxWinners')::integer) stored not null,
  min_valid_submissions integer generated always as ((data->>'minValidSubmissions')::integer) stored not null,
  constraint payout_policies_data_chk   check (jsonb_typeof(data) = 'object' and data->>'id' = id and jsonb_array_length(data->'roundBps') = 3),
  -- the default split of a payout pool: the three rounds add up to 100%, none is below its floor, round 3 is at least its own floor
  constraint payout_policies_sum_chk    check (round_bps_1 + round_bps_2 + round_bps_3 = 10000),
  constraint payout_policies_floor_chk  check (min_round_bps between 0 and 3333 and round_bps_1 >= min_round_bps and round_bps_2 >= min_round_bps and round_bps_3 >= min_round3_bps and min_round3_bps between 0 and 10000),
  constraint payout_policies_shape_chk  check (max_participants between 1 and 5 and max_finalists between 1 and 2 and max_finalists <= max_participants and max_winners = 1 and min_valid_submissions >= 1),
  constraint payout_policies_version    unique (version)
);

create table finance.allocation_policies (
  id                    text primary key,
  data                  jsonb not null,
  rev                   integer not null default 1,
  recorded_at           timestamptz not null default now(),
  version               integer generated always as ((data->>'version')::integer) stored not null,
  bps_operations        integer generated always as ((data->'bps'->>'operations')::integer) stored not null,
  bps_founder           integer generated always as ((data->'bps'->>'founder')::integer) stored not null,
  bps_growth            integer generated always as ((data->'bps'->>'growth')::integer) stored not null,
  bps_compliance        integer generated always as ((data->'bps'->>'compliance')::integer) stored not null,
  tax_set_aside_bps     integer generated always as (coalesce((data->>'taxSetAsideBps')::integer, 0)) stored not null,
  founder_monthly_target bigint generated always as (coalesce((data->>'founderMonthlyTarget')::bigint, 0)) stored not null,
  constraint allocation_policies_data_chk check (jsonb_typeof(data) = 'object' and data->>'id' = id),
  -- the four internal budgets always add up to 100% of distributable revenue
  constraint allocation_policies_sum_chk  check (bps_operations + bps_founder + bps_growth + bps_compliance = 10000 and least(bps_operations, bps_founder, bps_growth, bps_compliance) >= 0),
  constraint allocation_policies_tax_chk  check (tax_set_aside_bps between 0 and 10000 and founder_monthly_target >= 0),
  constraint allocation_policies_version  unique (version)
);

create table finance.settings (
  id          text primary key,
  data        jsonb not null,
  rev         integer not null default 1,
  recorded_at timestamptz not null default now(),
  version     integer generated always as ((data->>'version')::integer) stored not null,
  tax_bps     integer generated always as ((data->>'taxBps')::integer) stored not null,
  constraint settings_data_chk check (jsonb_typeof(data) = 'object' and data->>'id' = id),
  constraint settings_tax_chk  check (tax_bps between 0 and 10000),
  constraint settings_version  unique (version)
);

-- ---------------------------------------------------------------------------------------------------------------------------------
-- Funding, provider traffic, refunds
-- ---------------------------------------------------------------------------------------------------------------------------------
-- The employer's funding payment. It counts as collected only once the provider (or an authorised person, for a manual transfer) has
-- confirmed that exactly the quoted amount arrived: a payment that is created, pending or failed has no confirmed amount.
create table finance.payments (
  id               text primary key,
  data             jsonb not null,
  rev              integer not null default 1,
  recorded_at      timestamptz not null default now(),
  project_id       text   generated always as (data->>'projectId') stored not null,
  snapshot_id      text   generated always as (data->>'snapshotId') stored not null,
  employer_id      text   generated always as (data->>'employerId') stored not null,
  amount           bigint generated always as ((data->>'amount')::bigint) stored not null,
  currency         text   generated always as (data->>'currency') stored not null,
  status           text   generated always as (data->>'status') stored not null,
  provider_id      text   generated always as (data->>'providerId') stored not null,
  provider_ref     text   generated always as (data->>'providerRef') stored,
  reference        text   generated always as (data->>'reference') stored,
  confirmed_amount bigint generated always as ((data->>'confirmedAmount')::bigint) stored,
  confirmed_at     text   generated always as (data->>'confirmedAt') stored,
  provider_fee     bigint generated always as (coalesce((data->>'providerFee')::bigint, 0)) stored not null,
  constraint payments_data_chk     check (jsonb_typeof(data) = 'object' and data->>'id' = id),
  constraint payments_amount_chk   check (amount between 1 and 1000000000000 and provider_fee between 0 and 1000000000000),
  constraint payments_currency_chk check (currency in ('VND','USD')),
  constraint payments_status_chk   check (status in ('CREATED','PENDING','CONFIRMED','ALLOCATED','PAYOUT_PENDING','PROCESSING','PAID','FAILED','REFUND_PENDING','REFUNDED','DISPUTED')),
  constraint payments_collected_chk check (status in ('CREATED','PENDING','FAILED') or (confirmed_amount = amount and confirmed_at is not null)),
  constraint payments_project_fk   foreign key (project_id) references finance.projects (id),
  constraint payments_snapshot_fk  foreign key (snapshot_id) references finance.snapshots (id)
);
create unique index payments_provider_ref on finance.payments (provider_id, provider_ref) where provider_ref is not null;
create unique index payments_reference    on finance.payments (reference) where reference is not null;
create index payments_project_idx on finance.payments (project_id);
create index payments_status_idx on finance.payments (status);

alter table finance.projects
  add constraint projects_payment_fk foreign key (payment_id) references finance.payments (id) deferrable initially deferred;

-- Everything sent to or received from a provider, whatever the provider said (the raw status is kept next to ours).
create table finance.provider_txns (
  id              text primary key,
  data            jsonb not null,
  rev             integer not null default 1,
  recorded_at     timestamptz not null default now(),
  provider_id     text   generated always as (data->>'providerId') stored not null,
  kind            text   generated always as (data->>'kind') stored not null,
  owner_id        text   generated always as (data->>'ownerId') stored not null,
  provider_ref    text   generated always as (data->>'providerRef') stored,
  amount          bigint generated always as ((data->>'amount')::bigint) stored not null,
  fee             bigint generated always as (coalesce((data->>'fee')::bigint, 0)) stored not null,
  status          text   generated always as (data->>'status') stored not null,
  constraint provider_txns_data_chk check (jsonb_typeof(data) = 'object' and data->>'id' = id),
  constraint provider_txns_kind_chk check (kind in ('PAYMENT','PAYOUT','REFUND')),
  constraint provider_txns_amount_chk check (amount between 0 and 1000000000000 and fee between 0 and 1000000000000)
);
create unique index provider_txns_ref on finance.provider_txns (provider_id, kind, provider_ref) where provider_ref is not null;
create index provider_txns_owner_idx on finance.provider_txns (owner_id);

-- Every webhook ever received, once. (provider_id, event_id) is unique, so a provider that retries an event cannot book it twice.
create table finance.webhook_events (
  id          text primary key,
  data        jsonb not null,
  rev         integer not null default 1,
  recorded_at timestamptz not null default now(),
  provider_id text    generated always as (data->>'providerId') stored not null,
  event_id    text    generated always as (data->>'eventId') stored not null,
  type        text    generated always as (data->>'type') stored not null,
  status      text    generated always as (data->>'status') stored not null,
  attempts    integer generated always as (coalesce((data->>'attempts')::integer, 0)) stored not null,
  constraint webhook_events_data_chk check (jsonb_typeof(data) = 'object' and data->>'id' = id),
  constraint webhook_events_unique   unique (provider_id, event_id)
);
create index webhook_events_status_idx on finance.webhook_events (status);

create table finance.refunds (
  id                   text primary key,
  data                 jsonb not null,
  rev                  integer not null default 1,
  recorded_at          timestamptz not null default now(),
  project_id           text   generated always as (data->>'projectId') stored not null,
  payment_id           text   generated always as (data->>'paymentId') stored not null,
  employer_id          text   generated always as (data->>'employerId') stored not null,
  kind                 text   generated always as (data->>'kind') stored not null,
  amount               bigint generated always as ((data->>'amount')::bigint) stored not null,
  status               text   generated always as (data->>'status') stored not null,
  idempotency_key      text   generated always as (data->>'idempotencyKey') stored,
  ledger_entry_id      text   generated always as (data->>'ledgerEntryId') stored,
  needs_reconciliation boolean generated always as (coalesce((data->>'needsReconciliation')::boolean, false)) stored not null,
  constraint refunds_data_chk   check (jsonb_typeof(data) = 'object' and data->>'id' = id),
  constraint refunds_amount_chk check (amount between 1 and 1000000000000),
  constraint refunds_status_chk check (status in ('REFUND_PENDING','REFUNDED','FAILED','DISPUTED')),
  -- a refund is exactly the sum of what its components say (the three pools that were never earned, the unearned fee, tax)
  constraint refunds_components_chk check (
    amount = finance.sum_ints(data->'components'->'pools')
           + coalesce((data->'components'->>'fee')::bigint, 0) + coalesce((data->'components'->>'tax')::bigint, 0)
           + coalesce((data->'components'->>'processingFee')::bigint, 0)),
  constraint refunds_project_fk foreign key (project_id) references finance.projects (id),
  constraint refunds_payment_fk foreign key (payment_id) references finance.payments (id)
);
create unique index refunds_idempotency on finance.refunds (idempotency_key) where idempotency_key is not null;
create index refunds_project_idx on finance.refunds (project_id);

-- ---------------------------------------------------------------------------------------------------------------------------------
-- Disputes, rights, fraud, exceptions
-- ---------------------------------------------------------------------------------------------------------------------------------
create table finance.disputes (
  id          text primary key,
  data        jsonb not null,
  rev         integer not null default 1,
  recorded_at timestamptz not null default now(),
  project_id  text    generated always as (data->>'projectId') stored not null,
  round       integer generated always as ((data->>'round')::integer) stored not null,
  type        text    generated always as (data->>'type') stored not null,
  status      text    generated always as (data->>'status') stored not null,
  hold        bigint  generated always as (coalesce((data->>'hold')::bigint, 0)) stored not null,
  resolved_at text    generated always as (data->>'resolvedAt') stored,
  constraint disputes_data_chk   check (jsonb_typeof(data) = 'object' and data->>'id' = id),
  constraint disputes_status_chk check (status in ('OPEN','RESOLVED')),
  constraint disputes_round_chk  check (round between 1 and 3 and hold between 0 and 1000000000000),
  constraint disputes_resolved_chk check ((status = 'RESOLVED') = (resolved_at is not null and data->'decision' is not null and data->>'decision' <> 'null')),
  constraint disputes_project_fk foreign key (project_id) references finance.projects (id)
);
-- one open dispute per project at a time
create unique index disputes_one_open_per_project on finance.disputes (project_id) where status = 'OPEN';

create table finance.licenses (
  id            text primary key,
  data          jsonb not null,
  rev           integer not null default 1,
  recorded_at   timestamptz not null default now(),
  project_id    text generated always as (data->>'projectId') stored not null,
  submission_id text generated always as (data->>'submissionId') stored not null,
  worker_id     text generated always as (data->>'workerId') stored not null,
  employer_id   text generated always as (data->>'employerId') stored not null,
  basis         text generated always as (data->>'basis') stored not null,
  allocation_id text generated always as (data->>'allocationId') stored,
  evidence_ref  text generated always as (data->>'evidenceRef') stored,
  constraint licenses_data_chk  check (jsonb_typeof(data) = 'object' and data->>'id' = id),
  -- a licence follows either the paid final delivery, or an explicit written agreement with its compensation reference
  constraint licenses_basis_chk check ((basis = 'FINAL_DELIVERY_PAID' and allocation_id is not null) or (basis = 'EXPLICIT_AGREEMENT' and evidence_ref is not null)),
  constraint licenses_project_fk    foreign key (project_id) references finance.projects (id),
  constraint licenses_submission_fk foreign key (submission_id) references finance.submissions (id),
  constraint licenses_allocation_fk foreign key (allocation_id) references finance.allocations (id),
  constraint licenses_unique        unique (submission_id)
);

create table finance.violations (
  id            text primary key,
  data          jsonb not null,
  rev           integer not null default 1,
  recorded_at   timestamptz not null default now(),
  type          text generated always as (data->>'type') stored not null,
  project_id    text generated always as (data->>'projectId') stored not null,
  submission_id text generated always as (data->>'submissionId') stored not null,
  employer_id   text generated always as (data->>'employerId') stored not null,
  constraint violations_data_chk check (jsonb_typeof(data) = 'object' and data->>'id' = id),
  constraint violations_project_fk foreign key (project_id) references finance.projects (id),
  constraint violations_submission_fk foreign key (submission_id) references finance.submissions (id)
);

create table finance.fraud_flags (
  id          text primary key,
  data        jsonb not null,
  rev         integer not null default 1,
  recorded_at timestamptz not null default now(),
  type        text generated always as (data->>'type') stored not null,
  severity    text generated always as (data->>'severity') stored not null,
  status      text generated always as (data->>'status') stored not null,
  project_id  text generated always as (data->>'projectId') stored,
  constraint fraud_flags_data_chk     check (jsonb_typeof(data) = 'object' and data->>'id' = id),
  constraint fraud_flags_status_chk   check (status in ('OPEN','CLEARED')),
  constraint fraud_flags_severity_chk check (severity in ('LOW','MEDIUM','HIGH')),
  constraint fraud_flags_reviewed_chk check (status = 'OPEN' or (data->>'reviewedBy' is not null and data->>'reviewedAt' is not null)),
  constraint fraud_flags_project_fk   foreign key (project_id) references finance.projects (id)
);
create index fraud_flags_open_idx on finance.fraud_flags (status) where status = 'OPEN';

-- Money that did not match what was expected, waiting for a person to look at it.
create table finance.exceptions (
  id          text primary key,
  data        jsonb not null,
  rev         integer not null default 1,
  recorded_at timestamptz not null default now(),
  type        text generated always as (data->>'type') stored not null,
  project_id  text generated always as (data->>'projectId') stored,
  payment_id  text generated always as (data->>'paymentId') stored,
  status      text generated always as (data->>'status') stored not null,
  constraint exceptions_data_chk     check (jsonb_typeof(data) = 'object' and data->>'id' = id),
  constraint exceptions_status_chk   check (status in ('OPEN','RESOLVED')),
  constraint exceptions_resolved_chk check (status = 'OPEN' or (data->>'resolvedBy' is not null and data->>'resolvedAt' is not null and data->>'resolution' is not null)),
  constraint exceptions_project_fk   foreign key (project_id) references finance.projects (id)
);
create index exceptions_open_idx on finance.exceptions (status) where status = 'OPEN';

-- ---------------------------------------------------------------------------------------------------------------------------------
-- Revenue: what the company earned, how it was split, and the founder compensation reserve
-- ---------------------------------------------------------------------------------------------------------------------------------
-- Revenue events as they are earned (a fee refund is a negative row). Nothing here is ever edited.
create table finance.revenue_ledger (
  id          text primary key,
  data        jsonb not null,
  rev         integer not null default 1,
  recorded_at timestamptz not null default now(),
  project_id  text   generated always as (data->>'projectId') stored not null,
  type        text   generated always as (data->>'type') stored not null,
  amount      bigint generated always as ((data->>'amount')::bigint) stored not null,
  constraint revenue_ledger_data_chk check (jsonb_typeof(data) = 'object' and data->>'id' = id),
  constraint revenue_ledger_type_chk check (type in ('PLATFORM_FEE','PROCESSING_RECOVERY','FEE_REVERSAL')),
  constraint revenue_ledger_sign_chk check ((type = 'FEE_REVERSAL' and amount between -1000000000000 and -1) or (type <> 'FEE_REVERSAL' and amount between 0 and 1000000000000)),
  constraint revenue_ledger_project_fk foreign key (project_id) references finance.projects (id)
);

-- One allocation of earned revenue into the four budgets. The split is exact: shares + tax set-aside = net, with no unit left over.
create table finance.revenue_allocations (
  id               text primary key,
  data             jsonb not null,
  rev              integer not null default 1,
  recorded_at      timestamptz not null default now(),
  project_id       text    generated always as (data->>'projectId') stored not null,
  sweep_id         text    generated always as (data->>'sweepId') stored not null,
  gross            bigint  generated always as ((data->>'gross')::bigint) stored not null,
  provider_fees    bigint  generated always as ((data->>'providerFees')::bigint) stored not null,
  net              bigint  generated always as ((data->>'net')::bigint) stored not null,
  tax_set_aside    bigint  generated always as ((data->>'taxSetAside')::bigint) stored not null,
  distributable    bigint  generated always as ((data->>'distributable')::bigint) stored not null,
  shortfall        bigint  generated always as ((data->>'shortfall')::bigint) stored not null,
  share_operations bigint  generated always as ((data->'shares'->>'operations')::bigint) stored not null,
  share_founder    bigint  generated always as ((data->'shares'->>'founder')::bigint) stored not null,
  share_growth     bigint  generated always as ((data->'shares'->>'growth')::bigint) stored not null,
  share_compliance bigint  generated always as ((data->'shares'->>'compliance')::bigint) stored not null,
  bps_operations   integer generated always as ((data->'bps'->>'operations')::integer) stored not null,
  bps_founder      integer generated always as ((data->'bps'->>'founder')::integer) stored not null,
  bps_growth       integer generated always as ((data->'bps'->>'growth')::integer) stored not null,
  bps_compliance   integer generated always as ((data->'bps'->>'compliance')::integer) stored not null,
  policy_version   integer generated always as ((data->>'policyVersion')::integer) stored not null,
  month            text    generated always as (data->>'month') stored not null,
  constraint revenue_allocations_data_chk  check (jsonb_typeof(data) = 'object' and data->>'id' = id),
  constraint revenue_allocations_range_chk check (least(gross, provider_fees, net, tax_set_aside, distributable, shortfall, share_operations, share_founder, share_growth, share_compliance) >= 0
                                                  and greatest(gross, provider_fees, net) <= 1000000000000),
  constraint revenue_allocations_net_chk   check (net = greatest(0, gross - provider_fees) and shortfall = greatest(0, provider_fees - gross)),
  constraint revenue_allocations_split_chk check (tax_set_aside + distributable = net and share_operations + share_founder + share_growth + share_compliance = distributable),
  constraint revenue_allocations_bps_chk   check (bps_operations + bps_founder + bps_growth + bps_compliance = 10000),
  constraint revenue_allocations_month_chk check (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  constraint revenue_allocations_project_fk foreign key (project_id) references finance.projects (id),
  constraint revenue_allocations_unique    unique (project_id, sweep_id)
);

-- The founder compensation reserve: ACCRUAL rows come from an allocation, PAYMENT rows from an approved ledger entry. Nothing else.
create table finance.founder_ledger (
  id              text primary key,
  data            jsonb not null,
  rev             integer not null default 1,
  recorded_at     timestamptz not null default now(),
  seq             bigint generated always as ((data->>'seq')::bigint) stored not null,
  type            text   generated always as (data->>'type') stored not null,
  amount          bigint generated always as ((data->>'amount')::bigint) stored not null,
  month           text   generated always as (data->>'month') stored not null,
  allocation_id   text   generated always as (data->>'allocationId') stored,
  ledger_entry_id text   generated always as (data->>'ledgerEntryId') stored,
  proposed_by     text   generated always as (data->>'proposedBy') stored,
  approved_by     text   generated always as (data->>'approvedBy') stored,
  constraint founder_ledger_data_chk   check (jsonb_typeof(data) = 'object' and data->>'id' = id),
  constraint founder_ledger_type_chk   check (type in ('ACCRUAL','PAYMENT')),
  constraint founder_ledger_amount_chk check (amount between 1 and 1000000000000 and month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  -- an accrual points at the allocation that produced it; a payment at the ledger entry that moved the money, approved by someone other than the proposer
  constraint founder_ledger_shape_chk check (
    (type = 'ACCRUAL' and allocation_id is not null)
    or (type = 'PAYMENT' and ledger_entry_id is not null and proposed_by is not null and approved_by is not null and proposed_by <> approved_by)),
  constraint founder_ledger_seq unique (seq),
  constraint founder_ledger_allocation_fk foreign key (allocation_id) references finance.revenue_allocations (id)
);

-- ---------------------------------------------------------------------------------------------------------------------------------
-- Maker-checker approvals
-- ---------------------------------------------------------------------------------------------------------------------------------
create table finance.approvals (
  id              text primary key,
  data            jsonb not null,
  rev             integer not null default 1,
  recorded_at     timestamptz not null default now(),
  kind            text    generated always as (data->>'kind') stored not null,
  amount          bigint  generated always as (coalesce((data->>'amount')::bigint, 0)) stored not null,
  maker_id        text    generated always as (data->>'makerId') stored not null,
  status          text    generated always as (data->>'status') stored not null,
  decided_by      text    generated always as (data->>'decidedBy') stored,
  decision_reason text    generated always as (data->>'decisionReason') stored,
  created_at_ts   timestamptz generated always as (finance.iso_ts(data->>'createdAt')) stored not null,
  expires_at_ts   timestamptz generated always as (finance.iso_ts(data->>'expiresAt')) stored not null,
  decided_at_ts   timestamptz generated always as (finance.iso_ts(data->>'decidedAt')) stored,
  constraint approvals_data_chk   check (jsonb_typeof(data) = 'object' and data->>'id' = id),
  constraint approvals_status_chk check (status in ('PENDING','APPROVED','REJECTED','EXPIRED')),
  constraint approvals_amount_chk check (amount between 0 and 1000000000000 and expires_at_ts > created_at_ts),
  -- the person who asked is never the person who approves
  constraint approvals_maker_checker_chk check (decided_by is null or decided_by <> maker_id),
  constraint approvals_decided_chk check (
    (status = 'PENDING' and decided_by is null and decided_at_ts is null)
    or (status in ('APPROVED','REJECTED') and decided_by is not null and decided_at_ts is not null)
    or status = 'EXPIRED'),
  constraint approvals_reason_chk check (status <> 'REJECTED' or char_length(btrim(coalesce(decision_reason, ''))) >= 5),
  -- a request that was not decided in time cannot be approved afterwards
  constraint approvals_ttl_chk    check (status <> 'APPROVED' or decided_at_ts <= expires_at_ts)
);
create index approvals_pending_idx on finance.approvals (created_at_ts) where status = 'PENDING';

-- ---------------------------------------------------------------------------------------------------------------------------------
-- Digital Experience Cards and certificates
-- ---------------------------------------------------------------------------------------------------------------------------------
create table finance.records (
  id              text primary key,
  data            jsonb not null,
  rev             integer not null default 1,
  recorded_at     timestamptz not null default now(),
  verification_id text   generated always as (data->>'verificationId') stored not null,
  kind            text   generated always as (data->>'kind') stored not null,
  worker_id       text   generated always as (data->>'workerId') stored not null,
  project_id      text   generated always as (data->>'projectId') stored not null,
  status          text   generated always as (data->>'status') stored not null,
  content_hash    text   generated always as (data->>'contentHash') stored not null,
  signature       text   generated always as (data->>'signature') stored,
  key_id          text   generated always as (data->>'keyId') stored,
  constraint records_data_chk   check (jsonb_typeof(data) = 'object' and data->>'id' = id),
  constraint records_kind_chk   check (kind in ('ROUND_COMPLETION','FINAL_SELECTION','PROJECT_COMPLETION')),
  constraint records_status_chk check (status in ('PENDING_SIGNATURE','ISSUED','REVOKED')),
  constraint records_hash_chk   check (content_hash ~ '^[0-9a-f]{64}$'),
  constraint records_signed_chk check (status <> 'ISSUED' or (signature is not null and key_id is not null)),
  constraint records_revoked_chk check ((status = 'REVOKED') = (data->>'revokedAt' is not null and char_length(btrim(coalesce(data->>'revokedReason', ''))) >= 5)),
  constraint records_project_fk foreign key (project_id) references finance.projects (id),
  constraint records_verification unique (verification_id)
);
create index records_worker_idx on finance.records (worker_id);

-- ---------------------------------------------------------------------------------------------------------------------------------
-- The ledger and the audit trail
-- ---------------------------------------------------------------------------------------------------------------------------------
create table finance.ledger_entries (
  id              text primary key,
  data            jsonb not null,
  rev             integer not null default 1,
  recorded_at     timestamptz not null default now(),
  seq             bigint generated always as ((data->>'seq')::bigint) stored not null,
  kind            text   generated always as (data->>'kind') stored not null,
  currency        text   generated always as (data->>'currency') stored not null,
  project_id      text   generated always as (data->'refs'->>'projectId') stored,
  prev_hash       text   generated always as (data->>'prevHash') stored not null,
  hash            text   generated always as (data->>'hash') stored not null,
  idempotency_key text   generated always as (data->>'idempotencyKey') stored,
  constraint ledger_entries_data_chk     check (jsonb_typeof(data) = 'object' and data->>'id' = id and jsonb_typeof(data->'lines') = 'array'),
  constraint ledger_entries_currency_chk check (currency in ('VND','USD')),
  constraint ledger_entries_hash_chk     check (hash ~ '^[0-9a-f]{64}$' and prev_hash ~ '^[0-9a-f]{64}$'),
  constraint ledger_entries_seq          unique (seq)
);
create unique index ledger_entries_idempotency on finance.ledger_entries (idempotency_key) where idempotency_key is not null;
create index ledger_entries_kind_idx on finance.ledger_entries (kind);
create index ledger_entries_project_idx on finance.ledger_entries (project_id);

-- Running totals per account. NOT written by the application: the ledger trigger in 0002 keeps it in step with every entry.
create table finance.ledger_balances (
  id            text primary key,
  debit         bigint  not null default 0,
  credit        bigint  not null default 0,
  rev           integer not null default 1,
  account_class text    generated always as (split_part(id, ':', 1)) stored not null,
  constraint ledger_balances_class_chk check (account_class in ('asset','liability','revenue','expense')),
  constraint ledger_balances_range_chk check (debit between 0 and 100000000000000000 and credit between 0 and 100000000000000000),
  -- an asset (cash held) or a liability (what is owed) can never be driven below zero
  constraint ledger_balances_overdraft_chk check ((account_class = 'asset' and debit >= credit) or (account_class = 'liability' and credit >= debit) or account_class in ('revenue','expense'))
);

create table finance.audit_logs (
  id          text primary key,
  data        jsonb not null,
  rev         integer not null default 1,
  recorded_at timestamptz not null default now(),
  seq         bigint generated always as ((data->>'seq')::bigint) stored not null,
  at          text   generated always as (data->>'at') stored not null,
  actor_id    text   generated always as (data->>'actorId') stored not null,
  actor_role  text   generated always as (data->>'actorRole') stored not null,
  action      text   generated always as (data->>'action') stored not null,
  entity      text   generated always as (data->>'entity') stored not null,
  entity_id   text   generated always as (data->>'entityId') stored not null,
  prev_hash   text   generated always as (data->>'prevHash') stored not null,
  hash        text   generated always as (data->>'hash') stored not null,
  constraint audit_logs_data_chk check (jsonb_typeof(data) = 'object' and data->>'id' = id),
  constraint audit_logs_hash_chk check (hash ~ '^[0-9a-f]{64}$' and prev_hash ~ '^[0-9a-f]{64}$'),
  constraint audit_logs_seq      unique (seq)
);
create index audit_logs_entity_idx on finance.audit_logs (entity, entity_id);
create index audit_logs_actor_idx  on finance.audit_logs (actor_id);
create index audit_logs_action_idx on finance.audit_logs (action);

-- ---------------------------------------------------------------------------------------------------------------------------------
-- Housekeeping collections
-- ---------------------------------------------------------------------------------------------------------------------------------
create table finance.notifications (
  id          text primary key,
  data        jsonb not null,
  rev         integer not null default 1,
  recorded_at timestamptz not null default now(),
  user_id     text    generated always as (data->>'userId') stored not null,
  is_read     boolean generated always as (coalesce((data->>'read')::boolean, false)) stored not null,
  constraint notifications_data_chk check (jsonb_typeof(data) = 'object' and data->>'id' = id)
);
create index notifications_user_idx on finance.notifications (user_id, is_read);

create table finance.idempotency (
  id          text primary key,
  data        jsonb not null,
  rev         integer not null default 1,
  recorded_at timestamptz not null default now(),
  constraint idempotency_data_chk check (jsonb_typeof(data) = 'object' and data->>'id' = id)
);

create table finance.counters (
  id          text primary key,
  data        jsonb not null,
  rev         integer not null default 1,
  recorded_at timestamptz not null default now(),
  constraint counters_data_chk check (jsonb_typeof(data) = 'object' and data->>'id' = id)
);

comment on schema finance is 'Wellchance progressive payout and platform revenue engine. Rows are written by the finance engine only; see db/README.md.';
