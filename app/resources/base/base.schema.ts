import { z } from 'zod';

export const paginationParamsSchema = z.object({
  cursor: z.string().optional(),
  limit: z.number().min(1).max(100).default(20),
});

export type PaginationParams = z.infer<typeof paginationParamsSchema>;

export const paginatedResponseSchema = <T extends z.ZodType>(itemSchema: T) =>
  z.object({
    items: z.array(itemSchema),
    nextCursor: z.string().nullish(),
    hasMore: z.boolean(),
    resourceVersion: z.string().optional(),
    watchVersion: z.string().optional(),
  });

export type PaginatedResponse<T> = {
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
  /** The version the list was read at; a watch join is checked against it. */
  resourceVersion?: string;
  /**
   * Cache only: the newest version a watch wrote or deleted in this list. A
   * loader seed older than this would roll those writes back.
   */
  watchVersion?: string;
};

export const resourceMetadataSchema = z.object({
  uid: z.string(),
  name: z.string(),
  namespace: z.string().optional(),
  displayName: z.string(),
  description: z.string().optional(),
  resourceVersion: z.string(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date().optional(),
});

export type ResourceMetadata = z.infer<typeof resourceMetadataSchema>;
