import { Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { StorageConfig } from '../../config/storage.config';
import { FileStorage, LocalFileStorage } from './file-storage';
import { R2FileStorage } from './r2-file-storage';
import { StoredFilesRepository } from './stored-files.repository';

/** R2_* keys set → Cloudflare R2; otherwise a local folder (STORAGE_LOCAL_DIR, default ./storage). */
@Module({
  providers: [
    StoredFilesRepository,
    {
      provide: FileStorage,
      inject: [ConfigService],
      useFactory: (config: ConfigService): FileStorage => {
        const s = config.getOrThrow<StorageConfig>('storage');
        if (s.r2) {
          new Logger('Storage').log(`Uploads go to R2 bucket "${s.r2.bucket}"`);
          return new R2FileStorage(s.r2);
        }
        return new LocalFileStorage(s.localDir);
      },
    },
  ],
  exports: [FileStorage, StoredFilesRepository],
})
export class StorageModule {}
