import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { SecurityModule } from '../security/security.module';
import { UsersModule } from '../users/users.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { ProfileController } from './controllers/profile.controller';
import { ProfileService } from './services/profile.service';

@Module({
  imports: [AuthModule, SecurityModule, UsersModule, WorkspacesModule],
  controllers: [ProfileController],
  providers: [ProfileService],
})
export class ProfileModule {}
