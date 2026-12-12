import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { type Database, InjectDb } from '../../db/database.module';

/**
 * The storage keys behind a project or a workspace. Deleting the rows does not delete the files, so
 * read these first and remove them once the rows are gone.
 */
@Injectable()
export class StoredFilesRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  ofProject(projectId: string) {
    return this.keys(sql`p.id = ${projectId}`);
  }

  async ofWorkspace(workspaceId: string) {
    const logo = await this.db.execute(
      sql`select logo_key as key from workspaces where id = ${workspaceId} and logo_key is not null`,
    );
    return [
      ...(logo.rows as { key: string }[]).map((r) => r.key),
      ...(await this.keys(sql`p.workspace_id = ${workspaceId}`)),
    ];
  }

  private async keys(where: ReturnType<typeof sql>) {
    const res = await this.db.execute(sql`
      with p as (select id, avatar_key from projects p where ${where})
      select avatar_key as key from p
      union all select r.storage_key from requirements r join p on p.id = r.project_id
      union all select a.storage_key from result_attachments a
        join test_results t on t.id = a.result_id join p on p.id = t.project_id
      union all select a.storage_key from bug_attachments a
        join bugs b on b.id = a.bug_id join p on p.id = b.project_id
      union all select b.storage_key from visual_baselines b join p on p.id = b.project_id
      union all select s.storage_key from visual_snapshots s join p on p.id = s.project_id
      union all select s.diff_storage_key from visual_snapshots s join p on p.id = s.project_id
      union all select s.screenshot_key from explorer_steps s
        join explorer_sessions e on e.id = s.session_id join p on p.id = e.project_id`);
    return [
      ...new Set(
        (res.rows as { key: string | null }[]).flatMap((r) =>
          r.key ? [r.key] : [],
        ),
      ),
    ];
  }
}
