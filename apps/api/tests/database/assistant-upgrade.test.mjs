import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { mkdtemp, mkdir, cp, readdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import pg from 'pg';

test(
  'VRT-112–116: populated assistant schema upgrades preserve answers, audit history and disabled defaults',
  { timeout: 120000 },
  async () => {
    const base = new URL(process.env.TEST_DATABASE_URL ?? '');
    if (
      !['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname) ||
      !base.pathname.endsWith('_test')
    )
      throw Error('Requires a disposable local test server.');
    const name = `assistant_upgrade_${randomBytes(6).toString('hex')}`,
      url = new URL(base);
    url.pathname = `/${name}`;
    const admin = new pg.Client({ connectionString: base.toString() }),
      owner = new pg.Client({ connectionString: url.toString() });
    const fixture = await mkdtemp(join(tmpdir(), 'vaartiva-assistant-upgrade-')),
      directory = resolve('prisma/migrations'),
      prisma = resolve('node_modules/.bin/prisma');
    await admin.connect();
    let connected = false;
    try {
      await admin.query(`CREATE DATABASE "${name}"`);
      await owner.connect();
      connected = true;
      const baseline = (await readdir(directory))
        .filter((n) => /^\d{14}_/.test(n) && n <= '20270126000000_ai_voice_and_lifecycle')
        .sort();
      assert.ok(baseline.includes('20270126000000_ai_voice_and_lifecycle'));
      await mkdir(join(fixture, 'migrations'), { recursive: true });
      await cp(
        join(directory, 'migration_lock.toml'),
        join(fixture, 'migrations', 'migration_lock.toml'),
      );
      for (const migration of baseline)
        await cp(join(directory, migration), join(fixture, 'migrations', migration), {
          recursive: true,
        });
      const config = join(fixture, 'prisma.config.ts');
      await writeFile(
        config,
        `export default {schema:${JSON.stringify(resolve('prisma/schema.prisma'))},migrations:{path:${JSON.stringify(join(fixture, 'migrations'))}},datasource:{url:process.env.DATABASE_URL}};\n`,
      );
      const run = (args) => {
        const r = spawnSync(prisma, args, {
          env: {
            ...process.env,
            DATABASE_URL: url.toString(),
            MIGRATION_DATABASE_URL: url.toString(),
          },
          encoding: 'utf8',
          timeout: 60000,
        });
        assert.equal(r.status, 0, (r.stdout + r.stderr).replaceAll(url.toString(), '[redacted]'));
        return r.stdout;
      };
      run(['migrate', 'deploy', '--config', config]);
      const ids = {
        u: randomUUID(),
        w: randomUUID(),
        member: randomUUID(),
        meeting: randomUUID(),
        session: randomUUID(),
      };
      await owner.query('BEGIN');
      await owner.query(
        "INSERT INTO users(id,email,display_name,email_verified) VALUES($1,'upgrade@example.test','Synthetic upgrade user',true)",
        [ids.u],
      );
      await owner.query(
        "INSERT INTO workspaces(id,name,type) VALUES($1,'Synthetic upgrade','ORGANIZATION')",
        [ids.w],
      );
      await owner.query(
        "INSERT INTO workspace_members(id,workspace_id,user_id,role) VALUES($1,$2,$3,'OWNER')",
        [ids.member, ids.w, ids.u],
      );
      await owner.query(
        "INSERT INTO meetings(id,workspace_id,created_by_membership_id,title,status,started_at) VALUES($1,$2,$3,'Upgrade meeting','IN_PROGRESS',clock_timestamp())",
        [ids.meeting, ids.w, ids.member],
      );
      await owner.query(
        "INSERT INTO meeting_participants(workspace_id,meeting_id,workspace_member_id,role) VALUES($1,$2,$3,'HOST')",
        [ids.w, ids.meeting, ids.member],
      );
      await owner.query(
        'INSERT INTO meeting_media_sessions(id,workspace_id,meeting_id,room_name) VALUES($1,$2,$3,$4)',
        [ids.session, ids.w, ids.meeting, `upgrade-${ids.session}`],
      );
      await owner.query(
        "INSERT INTO knowledge_governance_policies(workspace_id,version,approval_reference,notice,transcript_indexing_allowed,transcript_max_age_seconds) VALUES($1,'APPROVED-UPGRADE','Synthetic test','Existing local indexing approval',true,3600)",
        [ids.w],
      );
      const completed = randomUUID(),
        pending = randomUUID();
      await owner.query(
        "INSERT INTO meeting_ai_interactions(id,session_id,requester_id,prompt,response,status,generation,retain_until) VALUES($1,$2,$3,'Historical question','Historical answer','COMPLETED',1,clock_timestamp()+interval '1 hour'),($4,$2,$3,'Historical pending',NULL,'QUEUED',1,clock_timestamp()+interval '1 hour')",
        [completed, ids.session, ids.u, pending],
      );
      await owner.query('COMMIT');
      const before = (
        await owner.query(
          'SELECT id,prompt,response,status FROM meeting_ai_interactions ORDER BY id',
        )
      ).rows;
      run(['migrate', 'deploy']);
      run(['migrate', 'deploy']);
      assert.deepEqual(
        (
          await owner.query(
            'SELECT id,prompt,response,status FROM meeting_ai_interactions ORDER BY id',
          )
        ).rows,
        before,
      );
      assert.equal(
        (
          await owner.query(
            'SELECT transcript_ai_context_allowed FROM knowledge_governance_policies',
          )
        ).rows[0].transcript_ai_context_allowed,
        false,
      );
      const row = (
        await owner.query(
          'SELECT state_version,stream_segments,published_characters,context_metadata FROM meeting_ai_interactions WHERE id=$1',
          [completed],
        )
      ).rows[0];
      assert.equal(row.state_version, '1');
      assert.deepEqual(row.stream_segments, []);
      assert.equal(row.published_characters, 0);
      assert.deepEqual(row.context_metadata, {});
      const governance = (
        await owner.query(
          'SELECT revision,approval_scope,version,notice,transcript_indexing_allowed FROM knowledge_governance_policies',
        )
      ).rows[0];
      assert.equal(governance.revision, 1);
      assert.equal(governance.version, 'APPROVED-UPGRADE');
      assert.equal(governance.notice, 'Existing local indexing approval');
      assert.equal(governance.transcript_indexing_allowed, true);
      assert.equal(governance.approval_scope.transcriptIndexingAllowed, true);
      assert.equal(governance.approval_scope.transcriptMaxAgeSeconds, 3600);
      assert.equal(governance.approval_scope.publicAiAllowed, false);
      assert.equal(
        (await owner.query('SELECT count(*) FROM ai_deployment_authorizations')).rows[0].count,
        '0',
      );
      const history = (
        await owner.query(
          'SELECT migration_name,checksum FROM _prisma_migrations WHERE finished_at IS NOT NULL',
        )
      ).rows;
      assert.equal(
        history.length,
        (await readdir(directory)).filter((name) => /^\d{14}_/.test(name)).length,
      );
      for (const migration of baseline)
        assert.equal(
          history.find((r) => r.migration_name === migration).checksum,
          createHash('sha256')
            .update(await readFile(join(directory, migration, 'migration.sql')))
            .digest('hex'),
        );
      run([
        'migrate',
        'diff',
        '--from-config-datasource',
        '--to-schema',
        resolve('prisma/schema.prisma'),
        '--exit-code',
      ]);
    } finally {
      if (connected) await owner.end();
      await admin.query(`DROP DATABASE IF EXISTS "${name}"`);
      await admin.end();
      await rm(fixture, { recursive: true, force: true });
    }
  },
);
