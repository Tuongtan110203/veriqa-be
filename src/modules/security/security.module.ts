import { Module } from '@nestjs/common';
import { PasswordHasher, ScryptPasswordHasher } from './password-hasher';
import { TokenService } from './token.service';

/** Crypto building blocks shared by auth, invitations and profile. */
@Module({
  providers: [
    TokenService,
    // port → adapter
    { provide: PasswordHasher, useClass: ScryptPasswordHasher },
  ],
  exports: [TokenService, PasswordHasher],
})
export class SecurityModule {}
