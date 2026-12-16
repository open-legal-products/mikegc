-- Migration date: 2026-12-16
-- A queued upload to an intake request is authorised before its file is
-- copied and converted, and the worker wrote the version afterwards through
-- create_document_version, which checks only that the document exists. A
-- request resolved or cancelled meanwhile still gained the version, and an
-- uploader removed from the organization meanwhile still added the document.
--
-- These functions take the locks every request command takes (the
-- organization, then the request), ask the intake rule again and write the
-- version in the same transaction. A refusal returns {"refused": true} and
-- writes nothing; the worker then removes the files it staged.

-- Whether p_actor may still write p_document's file, decided under the locks
-- request commands and member removal take. p_require_open is the rule for
-- changing an attachment (intake_document_editable: an open request the actor
-- can read). Without it the rule is the one for adding an attachment
-- (intake_attach_document: a request the actor can read, in any state, since
-- documents are added with a resolution too).
create or replace function public.intake_lock_document_write(p_actor uuid, p_document uuid, p_require_open boolean)
returns boolean language plpgsql set search_path = public, pg_temp as $$
declare v_org uuid;
begin
  select d.org_id into v_org from public.documents d
    where d.id = p_document and d.library_kind = 'intake_attachment';
  if v_org is null then return false; end if;
  perform 1 from public.organizations where id = v_org and deleted_at is null for update;
  if not found then return false; end if;
  perform 1 from public.intake_requests r where r.org_id = v_org and r.id in (
    select l.request_id from public.intake_request_documents l
      where l.document_id = p_document and l.org_id = v_org) for update;
  if p_require_open then
    return public.intake_document_editable(v_org, p_actor, p_document);
  end if;
  return exists(select 1 from public.intake_request_documents l
    where l.document_id = p_document and l.org_id = v_org
      and public.intake_can_read(v_org, p_actor, l.request_id));
end $$;

-- The upload worker's version write for an intake attachment: the first
-- version of a document being added (p_require_open false) or a further
-- version of an existing one (true). A retry of a version that was already
-- committed returns it, whatever has happened to the request since.
create or replace function public.create_intake_upload_version(
  p_actor uuid, p_document uuid, p_version jsonb, p_require_open boolean default true)
returns jsonb language plpgsql set search_path = public, pg_temp as $$
begin
  if not exists(select 1 from public.documents where id = p_document) then
    raise exception 'document_not_found' using errcode = 'P0002';
  end if;
  if exists(select 1 from public.document_versions v
      where v.id = (p_version->>'id')::uuid and v.document_id = p_document and v.deleted_at is null) then
    return jsonb_build_object('version', public.create_document_version(p_document, p_version, true));
  end if;
  if not public.intake_lock_document_write(p_actor, p_document, p_require_open) then
    return jsonb_build_object('refused', true);
  end if;
  return jsonb_build_object('version', public.create_document_version(p_document, p_version, true));
end $$;

-- The upload worker's in-place replacement of an intake attachment's version
-- (an editor save). Only the keys present in p_patch change. With
-- p_check_expected the version must still hold the bytes the save was based
-- on; a version that no longer matches returns {"version": null}.
create or replace function public.replace_intake_upload_version(
  p_actor uuid, p_document uuid, p_version uuid, p_patch jsonb,
  p_check_expected boolean default false, p_expected_storage_path text default null,
  p_expected_content_sha256 text default null)
returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare v public.document_versions;
begin
  if not public.intake_lock_document_write(p_actor, p_document, true) then
    return jsonb_build_object('refused', true);
  end if;
  update public.document_versions x set
    storage_path = case when p_patch ? 'storage_path' then p_patch->>'storage_path' else x.storage_path end,
    pdf_storage_path = case when p_patch ? 'pdf_storage_path' then p_patch->>'pdf_storage_path' else x.pdf_storage_path end,
    filename = case when p_patch ? 'filename' then p_patch->>'filename' else x.filename end,
    file_type = case when p_patch ? 'file_type' then p_patch->>'file_type' else x.file_type end,
    size_bytes = case when p_patch ? 'size_bytes' then (p_patch->>'size_bytes')::integer else x.size_bytes end,
    page_count = case when p_patch ? 'page_count' then (p_patch->>'page_count')::integer else x.page_count end,
    textless_page_count = case when p_patch ? 'textless_page_count'
      then (p_patch->>'textless_page_count')::integer else x.textless_page_count end,
    content_sha256 = case when p_patch ? 'content_sha256' then p_patch->>'content_sha256' else x.content_sha256 end,
    created_at = case when p_patch ? 'created_at' then (p_patch->>'created_at')::timestamptz else x.created_at end
  where x.id = p_version and x.document_id = p_document and x.deleted_at is null
    and (not p_check_expected or (x.storage_path = p_expected_storage_path
      and x.content_sha256 is not distinct from p_expected_content_sha256))
  returning x.* into v;
  if not found then return jsonb_build_object('version', null); end if;
  return jsonb_build_object('version', jsonb_build_object(
    'id', v.id, 'version_number', v.version_number, 'source', v.source, 'created_at', v.created_at,
    'filename', v.filename, 'file_type', v.file_type, 'size_bytes', v.size_bytes,
    'page_count', v.page_count, 'textless_page_count', v.textless_page_count));
end $$;

revoke all on function public.intake_lock_document_write(uuid,uuid,boolean) from public, anon, authenticated;
revoke all on function public.create_intake_upload_version(uuid,uuid,jsonb,boolean) from public, anon, authenticated;
revoke all on function public.replace_intake_upload_version(uuid,uuid,uuid,jsonb,boolean,text,text) from public, anon, authenticated;
grant execute on function public.intake_lock_document_write(uuid,uuid,boolean) to service_role;
grant execute on function public.create_intake_upload_version(uuid,uuid,jsonb,boolean) to service_role;
grant execute on function public.replace_intake_upload_version(uuid,uuid,uuid,jsonb,boolean,text,text) to service_role;
