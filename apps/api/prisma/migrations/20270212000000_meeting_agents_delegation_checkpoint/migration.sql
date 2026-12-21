BEGIN;
-- AlterTable
ALTER TABLE "meeting_ai_sessions" ADD COLUMN     "floor_generation" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "floor_lease_until" TIMESTAMPTZ(6),
ADD COLUMN     "floor_release_after" TIMESTAMPTZ(6),
ADD COLUMN     "floor_request_id" UUID;

-- AlterTable
ALTER TABLE "meeting_ai_interactions" ADD COLUMN     "agent_instance_id" UUID,
ADD COLUMN     "floor_generation" INTEGER;

-- AlterTable
ALTER TABLE "agent_executions" ADD COLUMN     "agent_instance_id" UUID,
ADD COLUMN     "checkpoint" JSONB NOT NULL DEFAULT '{"schemaVersion":1,"stage":"ACCEPTED","generation":0}',
ADD COLUMN     "delegation_id" UUID,
ADD COLUMN     "destination" TEXT NOT NULL DEFAULT 'PRIVATE_ASSISTANT_TEXT',
ADD COLUMN     "ownership_generation" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "private_assistant_messages" ADD COLUMN     "agent_instance_id" UUID,
ADD COLUMN     "delegation_id" UUID,
ADD COLUMN     "destination" TEXT NOT NULL DEFAULT 'PRIVATE_ASSISTANT_TEXT';

-- CreateTable
CREATE TABLE "meeting_agent_instances" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "meeting_id" UUID NOT NULL,
    "occurrence_id" UUID,
    "owner_id" UUID NOT NULL,
    "definition_id" TEXT NOT NULL,
    "definition_version" TEXT NOT NULL DEFAULT '1.0.0',
    "visibility" TEXT NOT NULL,
    "identity_key" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'AVAILABLE',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "meeting_agent_instances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_delegations" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "meeting_id" UUID NOT NULL,
    "occurrence_id" UUID,
    "owner_id" UUID NOT NULL,
    "agent_instance_id" UUID NOT NULL,
    "capability" TEXT NOT NULL,
    "audience" TEXT NOT NULL DEFAULT 'private',
    "effective_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "revoked_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_delegations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "meeting_agent_instances_identity_key_key" ON "meeting_agent_instances"("identity_key");

-- CreateIndex
CREATE INDEX "meeting_agents_roster_idx" ON "meeting_agent_instances"("workspace_id", "meeting_id", "visibility");

-- CreateIndex
CREATE INDEX "agent_delegations_owner_idx" ON "agent_delegations"("owner_id", "meeting_id", "expires_at");

-- AddForeignKey
ALTER TABLE "meeting_ai_interactions" ADD CONSTRAINT "meeting_ai_interactions_agent_instance_id_fkey" FOREIGN KEY ("agent_instance_id") REFERENCES "meeting_agent_instances"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "agent_executions" ADD CONSTRAINT "agent_executions_agent_instance_id_fkey" FOREIGN KEY ("agent_instance_id") REFERENCES "meeting_agent_instances"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "agent_executions" ADD CONSTRAINT "agent_executions_delegation_id_fkey" FOREIGN KEY ("delegation_id") REFERENCES "agent_delegations"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "private_assistant_messages" ADD CONSTRAINT "private_assistant_messages_agent_instance_id_fkey" FOREIGN KEY ("agent_instance_id") REFERENCES "meeting_agent_instances"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "private_assistant_messages" ADD CONSTRAINT "private_assistant_messages_delegation_id_fkey" FOREIGN KEY ("delegation_id") REFERENCES "agent_delegations"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "meeting_agent_instances" ADD CONSTRAINT "meeting_agent_instances_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "meeting_agent_instances" ADD CONSTRAINT "meeting_agent_instances_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "meeting_agent_instances" ADD CONSTRAINT "meeting_agent_instances_workspace_id_meeting_id_fkey" FOREIGN KEY ("workspace_id", "meeting_id") REFERENCES "meetings"("workspace_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "meeting_agent_instances" ADD CONSTRAINT "meeting_agent_instances_workspace_id_meeting_id_occurrence_fkey" FOREIGN KEY ("workspace_id", "meeting_id", "occurrence_id") REFERENCES "meeting_occurrences"("workspace_id", "meeting_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "agent_delegations" ADD CONSTRAINT "agent_delegations_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "agent_delegations" ADD CONSTRAINT "agent_delegations_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "agent_delegations" ADD CONSTRAINT "agent_delegations_workspace_id_meeting_id_fkey" FOREIGN KEY ("workspace_id", "meeting_id") REFERENCES "meetings"("workspace_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "agent_delegations" ADD CONSTRAINT "agent_delegations_workspace_id_meeting_id_occurrence_id_fkey" FOREIGN KEY ("workspace_id", "meeting_id", "occurrence_id") REFERENCES "meeting_occurrences"("workspace_id", "meeting_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "agent_delegations" ADD CONSTRAINT "agent_delegations_agent_instance_id_fkey" FOREIGN KEY ("agent_instance_id") REFERENCES "meeting_agent_instances"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE meeting_agent_instances ADD CONSTRAINT meeting_agent_definition_bound CHECK(
 definition_version='1.0.0' AND status IN ('AVAILABLE','STOPPED') AND revision>0 AND
 ((visibility='PUBLIC' AND definition_id IN ('agenda-facilitator','decision-facilitator')) OR
 (visibility IN ('PRIVATE','BACKGROUND') AND definition_id IN ('knowledge-specialist','decision-analyst','meeting-summary'))));
ALTER TABLE agent_delegations ADD CONSTRAINT delegation_bounds CHECK(audience='private' AND capability IN ('knowledge_retrieval','structured_analysis','draft_summary') AND expires_at>effective_at AND expires_at<=created_at+interval '1 hour');
ALTER TABLE agent_executions ADD CONSTRAINT agent_destination_bound CHECK(destination IN ('PRIVATE_ASSISTANT_TEXT','PRIVATE_WHISPER_TEXT'));
ALTER TABLE private_assistant_messages ADD CONSTRAINT private_destination_bound CHECK(destination IN ('PRIVATE_ASSISTANT_TEXT','PRIVATE_WHISPER_TEXT'));
ALTER TABLE agent_executions ADD CONSTRAINT agent_checkpoint_bound CHECK(
 jsonb_typeof(checkpoint)='object' AND checkpoint ?& ARRAY['schemaVersion','stage','generation'] AND
 checkpoint->>'schemaVersion'='1' AND checkpoint->>'stage' IN ('ACCEPTED','CONTEXT_READY','INVOKING','RESULT_VALIDATED','COMPLETED','TERMINAL') AND
 (checkpoint - 'schemaVersion' - 'stage' - 'generation')='{}'::jsonb AND (checkpoint->>'generation')::integer=ownership_generation AND ownership_generation>=0 AND octet_length(checkpoint::text)<=150);
ALTER TABLE meeting_agent_instances ENABLE ROW LEVEL SECURITY;
ALTER TABLE meeting_agent_instances FORCE ROW LEVEL SECURITY;
ALTER TABLE agent_delegations ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_delegations FORCE ROW LEVEL SECURITY;
CREATE FUNCTION vaartiva_meeting_agent_access(w uuid,m uuid,o uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT public.vaartiva_registered_user_id() IS NOT NULL AND public.vaartiva_active_membership(w) IS NOT NULL
 AND public.vaartiva_meeting_role(m) IS NOT NULL AND EXISTS(SELECT 1 FROM public.meetings WHERE id=m AND workspace_id=w AND status<>'CANCELLED')
 AND (o IS NULL OR EXISTS(SELECT 1 FROM public.meeting_occurrences WHERE id=o AND meeting_id=m AND workspace_id=w))
$$;
CREATE POLICY meeting_agent_read ON meeting_agent_instances FOR SELECT TO vaartiva_app USING(
 vaartiva_meeting_agent_access(workspace_id,meeting_id,occurrence_id) AND (visibility='PUBLIC' OR owner_id=vaartiva_registered_user_id()));
CREATE POLICY meeting_agent_insert ON meeting_agent_instances FOR INSERT TO vaartiva_app WITH CHECK(
 vaartiva_meeting_agent_access(workspace_id,meeting_id,occurrence_id) AND owner_id=vaartiva_registered_user_id()
 AND (visibility<>'PUBLIC' OR vaartiva_meeting_role(meeting_id)::text IN ('HOST','CO_HOST')));
CREATE POLICY meeting_agent_update ON meeting_agent_instances FOR UPDATE TO vaartiva_app USING(
 vaartiva_meeting_agent_access(workspace_id,meeting_id,occurrence_id) AND
 ((visibility='PUBLIC' AND vaartiva_meeting_role(meeting_id)::text IN ('HOST','CO_HOST')) OR (visibility<>'PUBLIC' AND owner_id=vaartiva_registered_user_id())))
 WITH CHECK(vaartiva_meeting_agent_access(workspace_id,meeting_id,occurrence_id));
CREATE POLICY delegation_owner ON agent_delegations TO vaartiva_app USING(
 owner_id=vaartiva_registered_user_id() AND vaartiva_meeting_agent_access(workspace_id,meeting_id,occurrence_id)) WITH CHECK(
 owner_id=vaartiva_registered_user_id() AND vaartiva_meeting_agent_access(workspace_id,meeting_id,occurrence_id) AND EXISTS(
 SELECT 1 FROM meeting_agent_instances a WHERE a.id=agent_instance_id AND a.owner_id=owner_id AND a.workspace_id=workspace_id AND a.meeting_id=meeting_id AND a.occurrence_id IS NOT DISTINCT FROM occurrence_id AND a.visibility<>'PUBLIC' AND a.status='AVAILABLE'));
GRANT SELECT,INSERT ON meeting_agent_instances,agent_delegations TO vaartiva_app;
GRANT UPDATE(status,revision,updated_at) ON meeting_agent_instances TO vaartiva_app;
GRANT UPDATE(revoked_at) ON agent_delegations TO vaartiva_app;
GRANT INSERT(destination,agent_instance_id,delegation_id) ON private_assistant_messages TO vaartiva_app;
CREATE FUNCTION vaartiva_delegation_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE a public.meeting_agent_instances;
BEGIN
 SELECT * INTO a FROM public.meeting_agent_instances WHERE id=NEW.agent_instance_id;
 IF TG_OP='INSERT' AND (a.id IS NULL OR a.owner_id<>NEW.owner_id OR a.workspace_id<>NEW.workspace_id OR a.meeting_id<>NEW.meeting_id OR a.occurrence_id IS DISTINCT FROM NEW.occurrence_id OR a.visibility='PUBLIC' OR a.status<>'AVAILABLE'
 OR NEW.capability IS DISTINCT FROM CASE a.definition_id WHEN 'knowledge-specialist' THEN 'knowledge_retrieval' WHEN 'decision-analyst' THEN 'structured_analysis' WHEN 'meeting-summary' THEN 'draft_summary' END
) THEN RAISE EXCEPTION 'Invalid delegation scope' USING ERRCODE='42501';END IF;
 IF TG_OP='UPDATE' AND OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at THEN RAISE EXCEPTION 'Revocation is final' USING ERRCODE='55000';END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER delegation_guard BEFORE INSERT OR UPDATE ON agent_delegations FOR EACH ROW EXECUTE FUNCTION vaartiva_delegation_guard();
CREATE FUNCTION vaartiva_agent_authority_current(iid uuid,did uuid) RETURNS boolean
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE a public.meeting_agent_instances;d public.agent_delegations;
BEGIN
 IF iid IS NULL THEN RETURN did IS NULL;END IF;
 SELECT * INTO a FROM public.meeting_agent_instances WHERE id=iid;
 IF a.id IS NULL OR a.status<>'AVAILABLE' OR a.owner_id IS DISTINCT FROM public.vaartiva_registered_user_id() OR NOT public.vaartiva_meeting_agent_access(a.workspace_id,a.meeting_id,a.occurrence_id) THEN RETURN false;END IF;
 IF EXISTS(SELECT 1 FROM public.meetings WHERE id=a.meeting_id AND status IN ('ENDED','CANCELLED')) AND a.definition_id<>'meeting-summary' THEN RETURN false;END IF;
 IF EXISTS(SELECT 1 FROM public.meeting_occurrences WHERE id=a.occurrence_id AND status IN ('ENDED','CANCELLED')) AND a.definition_id<>'meeting-summary' THEN RETURN false;END IF;
 IF did IS NULL THEN RETURN true;END IF;
 SELECT * INTO d FROM public.agent_delegations WHERE id=did AND agent_instance_id=iid AND owner_id=a.owner_id;
 RETURN d.id IS NOT NULL AND d.revoked_at IS NULL AND d.effective_at<=clock_timestamp() AND d.expires_at>clock_timestamp() AND d.audience='private';
END $$;
CREATE FUNCTION vaartiva_agent_authority_revoked() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF TG_TABLE_NAME='agent_delegations' THEN
  IF NEW.revoked_at IS NULL THEN RETURN NULL;END IF;
 ELSE
  IF NEW.status<>'STOPPED' THEN RETURN NULL;END IF;
 END IF;
 IF true THEN
  UPDATE public.private_assistant_messages SET response=NULL,source_snapshot=NULL,completed_at=NULL WHERE
   (TG_TABLE_NAME='agent_delegations' AND delegation_id=NEW.id) OR (TG_TABLE_NAME='meeting_agent_instances' AND agent_instance_id=NEW.id);
  DELETE FROM public.agent_executions WHERE (TG_TABLE_NAME='agent_delegations' AND delegation_id=NEW.id) OR (TG_TABLE_NAME='meeting_agent_instances' AND agent_instance_id=NEW.id);
  IF TG_TABLE_NAME='meeting_agent_instances' THEN UPDATE public.meeting_ai_interactions SET status='CANCELLED',audio_state='CANCELLED',response=NULL WHERE agent_instance_id=NEW.id AND status IN ('QUEUED','GENERATING','SPEAKING');END IF;
 END IF;RETURN NULL;
END $$;
CREATE TRIGGER delegation_revoked AFTER UPDATE ON agent_delegations FOR EACH ROW EXECUTE FUNCTION vaartiva_agent_authority_revoked();
CREATE TRIGGER instance_stopped AFTER UPDATE OF status ON meeting_agent_instances FOR EACH ROW EXECUTE FUNCTION vaartiva_agent_authority_revoked();
REVOKE ALL ON FUNCTION vaartiva_meeting_agent_access(uuid,uuid,uuid),vaartiva_delegation_guard(),vaartiva_agent_authority_current(uuid,uuid),vaartiva_agent_authority_revoked() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_meeting_agent_access(uuid,uuid,uuid),vaartiva_agent_authority_current(uuid,uuid) TO vaartiva_app;
CREATE FUNCTION vaartiva_checkpoint_generation() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.ownership_generation IS DISTINCT FROM OLD.ownership_generation THEN
  IF NEW.ownership_generation<>OLD.ownership_generation+1 OR NEW.attempts<>OLD.attempts+1 OR NEW.status<>'PROCESSING' THEN RAISE EXCEPTION 'Invalid execution generation' USING ERRCODE='55000';END IF;
  NEW.checkpoint:=jsonb_build_object('schemaVersion',1,'stage','ACCEPTED','generation',NEW.ownership_generation);
 END IF;
 IF NEW.status IN ('COMPLETED','FAILED','CANCELLED','TIMED_OUT') THEN NEW.checkpoint:=jsonb_build_object('schemaVersion',1,'stage',CASE WHEN NEW.status='COMPLETED' THEN 'COMPLETED' ELSE 'TERMINAL' END,'generation',NEW.ownership_generation);END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER checkpoint_generation BEFORE UPDATE ON agent_executions FOR EACH ROW EXECUTE FUNCTION vaartiva_checkpoint_generation();
REVOKE ALL ON FUNCTION vaartiva_checkpoint_generation() FROM PUBLIC;
COMMIT;
