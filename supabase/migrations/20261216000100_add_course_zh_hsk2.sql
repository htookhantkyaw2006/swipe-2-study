-- Add Chinese HSK 2 (zh-hsk2) as a supported course.
--
-- 1. Widen the courses_supported_scope check to include zh-hsk2.
-- 2. Create the zh-hsk2 course row, unpublished (it becomes visible only
--    after s2s_publish_staged_content succeeds).
-- 3. Widen the course guard in the four content-publication functions.
--    Each function's live definition is re-created with only the guard
--    line changed, so security settings, grants and the rest of the body
--    stay exactly as they are.

begin;

alter table public.courses drop constraint if exists courses_supported_scope;
alter table public.courses add constraint courses_supported_scope
  check (id in ('zh-hsk1', 'zh-hsk2', 'ja-n5'));

insert into public.courses (id, language, level_id, title, is_published, content_version)
values ('zh-hsk2', 'zh', 'HSK2', 'Chinese HSK 2', false, 1)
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
      'p_course_id not in (''zh-hsk1'', ''ja-n5'')',
      'p_course_id not in (''zh-hsk1'', ''zh-hsk2'', ''ja-n5'')'
    );
    if new_def = old_def then
      raise exception 'Course guard not found in function %', fn.proname;
    end if;
    execute new_def;
  end loop;
end
$$;

commit;
