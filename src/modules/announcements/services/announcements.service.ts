import { Injectable } from '@nestjs/common';
import { AppException } from '../../../common/app.exception';
import type { CreateAnnouncementDto } from '../dto/announcement.dto';
import { AnnouncementsRepository } from '../repositories/announcements.repository';

const notFound = () =>
  new AppException(404, 'ANNOUNCEMENT_NOT_FOUND', 'Announcement not found.');

/** Messages from the Veriqa team shown in the product (written in the admin site). */
@Injectable()
export class AnnouncementsService {
  constructor(private readonly repo: AnnouncementsRepository) {}

  live(userId: string) {
    return this.repo.live(userId);
  }

  list(p: { page: number; pageSize: number }) {
    return this.repo.list(p);
  }

  async create(by: string, dto: CreateAnnouncementDto) {
    if (
      dto.endsAt &&
      new Date(dto.endsAt).getTime() <=
        (dto.startsAt ? new Date(dto.startsAt).getTime() : Date.now())
    )
      throw new AppException(
        400,
        'VALIDATION_FAILED',
        'The end must be after the start.',
        { endsAt: ['The end must be after the start.'] },
      );
    const id = await this.repo.create({
      title: dto.title,
      body: dto.body ?? '',
      tone: dto.tone ?? 'info',
      linkUrl: dto.linkUrl || null,
      linkLabel: dto.linkUrl ? dto.linkLabel || null : null,
      workspaceId: dto.workspaceId ?? null,
      startsAt: dto.startsAt ?? null,
      endsAt: dto.endsAt ?? null,
      createdBy: by,
    });
    return await this.repo.byId(id);
  }

  async end(id: string) {
    if (!(await this.repo.byId(id))) throw notFound();
    await this.repo.end(id);
    return await this.repo.byId(id);
  }

  async remove(id: string) {
    if (!(await this.repo.byId(id))) throw notFound();
    await this.repo.remove(id);
  }
}
