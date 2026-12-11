-- One fixture list per kick-off. At most two extra accumulators per Saturday.
alter table public.weeks add column if not exists special_bets jsonb not null default '[]'
  check (jsonb_typeof(special_bets)='array' and jsonb_array_length(special_bets)<=2);
alter table public.weeks add column if not exists special_version integer not null default 0;
alter table public.fixtures add column if not exists special_prices jsonb;

-- Both the app and the scheduled job call this after refreshing the scores.
create or replace function public.settle_saturday(round_id integer)
returns void language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  w weeks%rowtype;
  bet jsonb;
  pick jsonb;
  f fixtures%rowtype;
  outcome text;
  margin int;
  charge int;
  pending boolean := false;
  updated_picks jsonb;
  updated_bets jsonb := '[]';
  penalties jsonb := '[]';
  item record;
  available numeric;
  paid numeric;
begin
  select * into strict w from weeks where id=round_id for update;
  if not exists(select 1 from selections where week_id=round_id)
    and not exists(select 1 from jsonb_array_elements(w.special_bets) b where jsonb_array_length(b->'picks')>0)
    then raise exception 'No selections'; end if;
  if w.special_bets='[]'::jsonb then raise exception 'No special rounds'; end if;
  -- Include the standard picks for fine calculation only.
  for bet in select value from jsonb_array_elements(
    jsonb_build_array(jsonb_build_object('market','O2.5','suffix',0,'picks',
      coalesce((select jsonb_agg(jsonb_build_object('player',player_name,'id',fixture_id))
        from selections where week_id=round_id),'[]'::jsonb))) || w.special_bets)
  loop
    updated_picks := '[]';
    for pick in select value from jsonb_array_elements(bet->'picks') loop
      select * into f from fixtures where id=(pick->>'id')::int and week_id=round_id;
      outcome := 'pending';
      charge := 0;
      margin := abs(f.home_score-f.away_score);
      if f.match_status in ('PST','CANC','ABD','POSTPONED','CANCELLED','CANCELED','ABANDONED') then
        outcome := 'void';
      elsif f.match_status in ('FT','AET','PEN') and margin is not null then
        if bet->>'market'='O2.5' then
          charge := case f.home_score+f.away_score when 0 then 5 when 1 then 2 else 0 end;
          outcome := case when f.home_score+f.away_score>=3 then 'won' else 'lost' end;
        elsif f.match_status <> 'FT' then
          -- Extra-time scores alone cannot settle a regulation-time pick.
          outcome := 'pending';
        elsif bet->>'market'='Result' then
          outcome := case when pick->>'choice'=case when f.home_score>f.away_score then 'Home'
            when f.home_score=f.away_score then 'Draw' else 'Away' end then 'won' else 'lost' end;
          if outcome='lost' then charge := case margin when 0 then 0 when 1 then 2 else 5 end; end if;
        else
          outcome := case when least(f.home_score,f.away_score)>0 then 'won' else 'lost' end;
          if outcome='lost' then charge := case margin when 0 then 5 when 1 then 0 else 2 end; end if;
        end if;
      end if;
      if outcome='pending' then pending := true; end if;
      updated_picks := updated_picks || (pick || jsonb_build_object('result',outcome,'score',
        case when margin is not null then f.home_score||'-'||f.away_score end));
      if charge>0 then
        penalties := penalties || jsonb_build_object('player',pick->>'player','amount',charge,
          'fixture',f.id,'suffix',bet->'suffix','market',bet->>'market',
          'reason',f.home_team||' '||f.home_score||'-'||f.away_score||' '||f.away_team);
      end if;
    end loop;
    if bet->>'market'<>'O2.5' then
      updated_bets := updated_bets || jsonb_set(bet,'{picks}',updated_picks);
    end if;
  end loop;
  delete from fines where week_id=round_id and not cleared;
  -- Collapse two £5 penalties in the same market. Credit cleared payments
  -- against that market before applying the cross-market cap.
  for item in
    with rows as (select *, count(*) filter(where amount=5) over(partition by player,suffix) as severe
      from jsonb_to_recordset(penalties) p(player text, amount int, fixture int, suffix int, market text, reason text))
    select player,suffix,market,min(fixture) as fixture,
      case when severe=2 then 20 else max(amount) end as amount,
      case when severe=2 then 'Double penalty' else max(reason) end as reason
    from rows group by player,suffix,market,severe,case when severe=2 then 0 else fixture end
    order by suffix,player,min(fixture)
  loop
    select 30-coalesce(sum(amount),0) into available from fines where week_id=round_id and player_name=item.player;
    select coalesce(sum(amount),0) into paid from fines where week_id=round_id and player_name=item.player and cleared
      and reason like item.market||' · %' and (fixture_id=item.fixture or item.amount=20);
    if least(available,item.amount-paid)>0 then
      insert into fines(week_id,player_name,amount,reason,fixture_id)
      values(round_id,item.player,least(available,item.amount-paid),item.market||' · '||item.reason,item.fixture);
    end if;
  end loop;
  update weeks set special_bets=updated_bets, special_version=special_version+1,
    status=case when pending then 'active' else 'completed' end where id=round_id;
end $$;
