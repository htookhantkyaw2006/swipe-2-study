-- Add Chinese HSK 5 (zh-hsk5) as a supported course.
--
-- Same shape as 20261216000300_add_course_zh_hsk4.sql:
-- 1. Widen the courses_supported_scope check to include zh-hsk5.
-- 2. Create the zh-hsk5 course row, unpublished (it becomes visible only
--    after s2s_publish_staged_content succeeds).
-- 3. Widen the course guard in the four content-publication functions,
--    re-creating each live definition with only the guard line changed.

begin;

alter table public.courses drop constraint if exists courses_supported_scope;
alter table public.courses add constraint courses_supported_scope
  check (id in ('zh-hsk1', 'zh-hsk2', 'zh-hsk3', 'zh-hsk4', 'zh-hsk5', 'ja-n5'));

insert into public.courses (id, language, level_id, title, is_published, content_version)
values ('zh-hsk5', 'zh', 'HSK5', 'Chinese HSK 5', false, 1)
on conflict (id) do nothing;

do $$
declare
  fn record;
  old_def text;
  new_def text;
begin
  for fn in
    select p.oid, p.proname
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.prokind = 'f'
      and p.proname in (
        's2s_stage_course_content',
        's2s_publish_staged_content',
        's2s_rollback_course_content',
        's2s_get_course_content_status'
      )
  loop
    old_def := pg_get_functiondef(fn.oid);
    new_def := replace(
      old_def,
      'p_course_id not in (''zh-hsk1'', ''zh-hsk2'', ''zh-hsk3'', ''zh-hsk4'', ''ja-n5'')',
      'p_course_id not in (''zh-hsk1'', ''zh-hsk2'', ''zh-hsk3'', ''zh-hsk4'', ''zh-hsk5'', ''ja-n5'')'
    );
    if new_def = old_def then
      raise exception 'Course guard not found in function %', fn.proname;
    end if;
    execute new_def;
  end loop;
end
$$;

commit;
