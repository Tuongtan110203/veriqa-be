import { Inject, Injectable } from '@nestjs/common';
import { type ConfigType } from '@nestjs/config';
import { visualConfig } from '../../../config/visual.config';
import { TokenService } from '../../security/token.service';
import type { Membership } from '../../workspaces/roles';
import type {
  CreateTargetDto,
  SaveLoginDto,
  UpdateTargetDto,
} from '../dto/site.dto';
import { VisualSiteRepository } from '../repositories/visual-site.repository';
import { assertAllowedUrl, UrlNotAllowed } from '../url-guard';
import { VisualErrors } from '../visual.errors';

export const MAX_TARGETS = 200;
/** Every page is captured 24 times a day on an hourly schedule: only for a small site. */
export const MAX_HOURLY_TARGETS = 50;

/** The pages of a project's website that Veriqa watches, and how it signs in to them. */
@Injectable()
export class VisualSiteService {
  constructor(
    private readonly repo: VisualSiteRepository,
    private readonly tokens: TokenService,
    @Inject(visualConfig.KEY)
    private readonly config: ConfigType<typeof visualConfig>,
  ) {}

  async get(projectId: string) {
    const [login, targets, checks, schedule] = await Promise.all([
      this.repo.login(projectId),
      this.repo.targets(projectId),
      this.repo.latestChecks(projectId, 1),
      this.repo.schedule(projectId),
    ]);
    return {
      login: login
        ? {
            loginUrl: login.loginUrl,
            username: login.username,
            usernameSelector: login.usernameSelector,
            passwordSelector: login.passwordSelector,
            submitSelector: login.submitSelector,
            hasPassword: true,
            updatedAt: login.updatedAt,
          }
        : null,
      targets: targets.map((t) => ({
        id: t.id,
        name: t.name,
        url: t.url,
        width: t.width,
        fullPage: t.fullPage,
        signedIn: t.signedIn,
        waitMs: t.waitMs,
      })),
      lastCheckId: checks[0]?.id ?? null,
      schedule: schedule
        ? {
            every:
              schedule.everyHours === 1
                ? 'hourly'
                : schedule.everyHours === 24
                  ? 'daily'
                  : 'weekly',
            nextRunAt: schedule.nextRunAt,
          }
        : null,
      allowsPrivateHosts: this.config.allowPrivateHosts,
      limits: { targets: MAX_TARGETS, hourlyTargets: MAX_HOURLY_TARGETS },
    };
  }

  /** The password is stored encrypted and never sent back. */
  async saveLogin(m: Membership, projectId: string, dto: SaveLoginDto) {
    await this.assertUrl(dto.loginUrl);
    const existing = await this.repo.login(projectId);
    if (!dto.password && !existing) throw VisualErrors.passwordRequired();
    await this.repo.saveLogin({
      projectId,
      loginUrl: dto.loginUrl,
      username: dto.username,
      passwordEncrypted: dto.password
        ? this.tokens.encrypt(dto.password)
        : existing.passwordEncrypted,
      usernameSelector: dto.usernameSelector || null,
      passwordSelector: dto.passwordSelector || null,
      submitSelector: dto.submitSelector || null,
      updatedBy: m.userId,
    });
    return this.get(projectId);
  }

  async deleteLogin(projectId: string) {
    await this.repo.deleteLogin(projectId);
  }

  async addTarget(projectId: string, dto: CreateTargetDto) {
    await this.assertUrl(dto.url);
    const [targets, schedule] = await Promise.all([
      this.repo.targets(projectId),
      this.repo.schedule(projectId),
    ]);
    if (targets.length >= MAX_TARGETS)
      throw VisualErrors.tooManyTargets(MAX_TARGETS);
    if (schedule?.everyHours === 1 && targets.length >= MAX_HOURLY_TARGETS)
      throw VisualErrors.hourlyTooMany(MAX_HOURLY_TARGETS);
    if (targets.some((t) => t.name === dto.name))
      throw VisualErrors.nameTaken();
    await this.repo.addTarget({
      projectId,
      name: dto.name,
      url: dto.url,
      width: dto.width ?? 1366,
      fullPage: dto.fullPage ?? true,
      signedIn: dto.signedIn ?? true,
      waitMs: dto.waitMs ?? 1000,
      // after the last one, also when pages in between were removed
      position: (targets.at(-1)?.position ?? -1) + 1,
    });
    return this.get(projectId);
  }

  async updateTarget(projectId: string, id: string, dto: UpdateTargetDto) {
    const target = await this.requireTarget(projectId, id);
    if (dto.url) await this.assertUrl(dto.url);
    if (dto.name && (await this.repo.nameTaken(projectId, dto.name, id)))
      throw VisualErrors.nameTaken();
    // renaming starts a new history: baselines and ignored areas are kept by name
    await this.repo.updateTarget(target.id, { ...dto });
    return this.get(projectId);
  }

  async deleteTarget(projectId: string, id: string) {
    await this.requireTarget(projectId, id);
    await this.repo.deleteTarget(id);
    return this.get(projectId);
  }

  /** Refuses addresses the server must not open (see visual.config). */
  async assertUrl(url: string) {
    try {
      await assertAllowedUrl(url, this.config.allowPrivateHosts);
    } catch (e) {
      if (e instanceof UrlNotAllowed)
        throw VisualErrors.urlNotAllowed(e.message);
      throw e;
    }
  }

  private async requireTarget(projectId: string, id: string) {
    const target = await this.repo.target(projectId, id);
    if (!target) throw VisualErrors.targetNotFound();
    return target;
  }
}
