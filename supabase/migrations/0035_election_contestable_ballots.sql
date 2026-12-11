-- 0035: Allow student council ballots when one or more positions have zero published candidates.
-- Additive & idempotent: replaces election_cast_ballot() so v_required counts only positions that
-- actually have at least one approved, published candidate standing for election.

create or replace function election_cast_ballot(
  p_election_id uuid,
  p_school_id uuid,
  p_user_id uuid,
  p_selections jsonb
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_election record;
  v_student_id uuid;
  v_required int;
  v_answered int;
  v_distinct int;
  v_bad int;
  v_part_id uuid;
  v_ballot_id uuid;
begin
  if p_selections is null or jsonb_typeof(p_selections) <> 'array' then
    return jsonb_build_object('ok', false, 'error', 'bad_request');
  end if;

  select id, status, start_at, end_at into v_election from elections
    where id = p_election_id and school_id = p_school_id;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;

  if v_election.status <> 'active' then
    return jsonb_build_object('ok', false, 'error', case v_election.status
      when 'scheduled' then 'not_open'
      when 'paused' then 'paused'
      when 'cancelled' then 'cancelled'
      else 'ended' end);
  end if;
  if now() < v_election.start_at then return jsonb_build_object('ok', false, 'error', 'not_open'); end if;
  if now() >= v_election.end_at then return jsonb_build_object('ok', false, 'error', 'ended'); end if;

  select s.id into v_student_id
    from students s
    where s.user_id = p_user_id and s.school_id = p_school_id and s.status = 'active'
    order by s.admission_number
    limit 1;
  if v_student_id is null then return jsonb_build_object('ok', false, 'error', 'not_eligible'); end if;

  -- Count every seat in this election that actually has >= 1 approved, published candidate.
  -- Positions with zero published candidates cannot be voted on and must not lock students out.
  select count(*) into v_required
    from election_positions p
   where p.election_id = p_election_id
     and exists (
       select 1 from election_candidates c
        where c.election_id = p_election_id
          and c.position_id = p.id
          and c.application_status = 'approved'
          and c.is_published
     );

  select count(*), count(distinct (e->>'position_id')) into v_answered, v_distinct
    from jsonb_array_elements(p_selections) e;
  if v_required < 1 or v_answered <> v_required or v_distinct <> v_answered then
    return jsonb_build_object('ok', false, 'error', 'incomplete_ballot',
      'positions_required', v_required, 'positions_answered', v_distinct);
  end if;

  select count(*) into v_bad from jsonb_array_elements(p_selections) e
    where coalesce(e->>'position_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or coalesce(e->>'candidate_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  if v_bad > 0 then return jsonb_build_object('ok', false, 'error', 'bad_selection'); end if;

  select count(*) into v_bad from jsonb_array_elements(p_selections) e
    where not exists (select 1 from election_positions p
      where p.id = (e->>'position_id')::uuid and p.election_id = p_election_id);
  if v_bad > 0 then return jsonb_build_object('ok', false, 'error', 'unknown_position'); end if;

  select count(*) into v_bad from jsonb_array_elements(p_selections) e
    where not exists (select 1 from election_candidates c
      where c.id = (e->>'candidate_id')::uuid
        and c.position_id = (e->>'position_id')::uuid
        and c.election_id = p_election_id
        and c.application_status = 'approved'
        and c.is_published);
  if v_bad > 0 then return jsonb_build_object('ok', false, 'error', 'candidate_not_standing'); end if;

  begin
    insert into election_voter_participation (election_id, school_id, student_id)
      values (p_election_id, p_school_id, v_student_id)
      returning id into v_part_id;
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'error', 'already_voted');
  end;

  insert into election_ballots (election_id, school_id)
    values (p_election_id, p_school_id)
    returning id into v_ballot_id;

  insert into election_ballot_selections (ballot_id, election_id, position_id, candidate_id)
    select v_ballot_id, p_election_id, (e->>'position_id')::uuid, (e->>'candidate_id')::uuid
      from jsonb_array_elements(p_selections) e;

  return jsonb_build_object('ok', true, 'ballot_id', v_ballot_id,
    'submitted_at', now(), 'positions_answered', v_answered);
end $$;

revoke all on function election_cast_ballot(uuid, uuid, uuid, jsonb) from public;
revoke all on function election_cast_ballot(uuid, uuid, uuid, jsonb) from anon, authenticated;
grant execute on function election_cast_ballot(uuid, uuid, uuid, jsonb) to service_role;
