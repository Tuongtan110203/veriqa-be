import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { EvidenceUploadsService } from '../services/evidence-uploads.service';

/** The link is the credential. Checked here so that strangers cannot make the server read 25 MB bodies. */
@Injectable()
export class EvidenceUploadGuard implements CanActivate {
  constructor(private readonly uploads: EvidenceUploadsService) {}

  canActivate(ctx: ExecutionContext): boolean {
    const { params } = ctx.switchToHttp().getRequest<Request>();
    this.uploads.assertLive(String(params.token));
    return true;
  }
}
