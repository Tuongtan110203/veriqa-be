import { Module } from '@nestjs/common';
import { AnnouncementsController } from './controllers/announcements.controller';
import { AnnouncementsRepository } from './repositories/announcements.repository';
import { AnnouncementsService } from './services/announcements.service';

/** Messages from the Veriqa team inside the product; written in the admin site (AdminModule). */
@Module({
  controllers: [AnnouncementsController],
  providers: [AnnouncementsRepository, AnnouncementsService],
  exports: [AnnouncementsService],
})
export class AnnouncementsModule {}
