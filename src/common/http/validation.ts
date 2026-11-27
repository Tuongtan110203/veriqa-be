import {
  HttpStatus,
  ValidationPipe,
  type ValidationError,
} from '@nestjs/common';
import { AppException } from '../app.exception';

/** { "email": ["Enter a valid email address."], "owner.id": ["…"] } — nested fields use dot paths. */
function flatten(
  errors: ValidationError[],
  parent = '',
  out: Record<string, string[]> = {},
) {
  for (const e of errors) {
    const path = parent ? `${parent}.${e.property}` : e.property;
    if (e.constraints) out[path] = Object.values(e.constraints);
    if (e.children?.length) flatten(e.children, path, out);
  }
  return out;
}

/** Global DTO validation; failures become VALIDATION_FAILED with per-field messages in error.details. */
export const appValidationPipe = () =>
  new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    exceptionFactory: (errors) => {
      const fields = flatten(errors);
      const first = Object.values(fields)[0]?.[0];
      return new AppException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        first ?? 'Some fields are invalid.',
        fields,
      );
    },
  });
