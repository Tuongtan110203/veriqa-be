import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { SecurityModule } from '../security/security.module';
import { StorageModule } from '../storage/storage.module';
import { UsersModule } from '../users/users.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { ProfileController } from './controllers/profile.controller';
import { AccountRepository } from './repositories/account.repository';
import { AccountService } from './services/account.service';
import { ProfileService } from './services/profile.service';

@Module({
  imports: [
    AuthModule,
    SecurityModule,
    StorageModule,
    UsersModule,
    WorkspacesModule,
  ],
  controllers: [ProfileController],
  providers: [ProfileService, AccountService, AccountRepository],
  exports: [AccountService],
})
export class ProfileModule {}
