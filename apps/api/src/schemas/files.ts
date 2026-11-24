import { z } from 'zod';
import { fileTypes } from '../config/file-types.js';

export const idSchema = z.union([z.uuid(), z.string().regex(/^[A-Za-z0-9]{5}$/)]);
export const listSchema = z.object({
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().max(255).default(''),
  retention: z.literal('expired').optional(),
  extension: z.string().refine((value) => value === '' || Object.hasOwn(fileTypes, value)).default(''),
  sortBy: z.enum(['uploadedAt', 'size', 'originalName']).default('uploadedAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});
export type ListQuery = z.infer<typeof listSchema>;

export const bundleSchema = z.object({
  ids: z.string().max(924).transform((value) => value.split(',').map((id) => id.toLowerCase())).pipe(
    z.array(idSchema).min(2).max(25).refine((ids) => new Set(ids.map((id) => id.toLowerCase())).size === ids.length),
  ),
});
