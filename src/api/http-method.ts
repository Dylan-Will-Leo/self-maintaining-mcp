import { z } from 'zod';

export const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'patch', 'head', 'options', 'trace'] as const;

export const HttpMethodSchema = z.enum(HTTP_METHODS);

export type HttpMethod = z.infer<typeof HttpMethodSchema>;
