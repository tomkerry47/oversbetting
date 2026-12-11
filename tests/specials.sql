-- Run against a disposable database with schema.sql and the special migration.
begin;
insert into weeks(id,week_number,saturday_date,target_date,season,special_bets)
values (1,18,'2026-12-12','2026-12-12','test',
'[{"market":"Result","suffix":1,"picks":[{"id":3,"player":"Tommy","choice":"Home"},{"id":4,"player":"Tommy","choice":"Draw"},{"id":1,"player":"Mikey","choice":"Away"},{"id":2,"player":"Mikey","choice":"Draw"}]},
{"market":"BTTS","suffix":2,"picks":[{"id":1,"player":"Tommy","choice":"Yes"},{"id":2,"player":"Tommy","choice":"Yes"},{"id":3,"player":"Mikey","choice":"Yes"},{"id":5,"player":"Mikey","choice":"Yes"}]}]');
insert into fixtures(id,week_id,api_fixture_id,provider_fixture_id,home_team,away_team,league_name,league_id,kick_off,home_score,away_score,match_status)
select i,1,i,i,'Home','Away','Test',1,now(),0,case when i in (3,4) then 2 else 0 end,case when i=5 then 'LIVE' else 'FT' end from generate_series(1,5)i;
insert into selections(week_id,fixture_id,player_name) values (1,1,'Tommy'),(1,2,'Tommy');
select settle_saturday(1);
do $$begin
 assert (select status='active' from weeks where id=1);
 assert (select sum(amount)=60 from fines where player_name='Tommy');
 assert (select sum(amount)=2 from fines where player_name='Mikey');
 assert (select special_bets#>>'{0,picks,3,result}'='won' from weeks where id=1);
end$$;
update fines set cleared=true where amount=20 and reason like 'Result%';
update fixtures set match_status='PST' where id=5;
select settle_saturday(1);
select settle_saturday(1);
do $$begin
 assert (select status='completed' from weeks where id=1);
 assert (select special_bets#>>'{1,picks,3,result}'='void' from weeks where id=1);
 assert (select sum(amount)=60 and count(*)=3 from fines where player_name='Tommy');
end$$;
rollback;
