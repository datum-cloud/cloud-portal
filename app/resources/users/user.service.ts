import {
  toUser,
  toUpdateUserPayload,
  toUpdateUserPreferencesPayload,
  type ComMiloapisIamV1Alpha1User,
  toUserIdentityList,
  toUserActiveSession,
  toUserActiveSessionList,
  toPasskeyList,
} from './user.adapter';
import {
  type User,
  type UpdateUserPreferencesInput,
  type UserSchema,
  type UserIdentity,
  type Passkey,
  UserActiveSession,
} from './user.schema';
import {
  GoMiloapisComMiloPkgApisIdentityV1Alpha1PasskeyList,
  GoMiloapisComMiloPkgApisIdentityV1Alpha1Session,
  GoMiloapisComMiloPkgApisIdentityV1Alpha1SessionList,
  GoMiloapisComMiloPkgApisIdentityV1Alpha1UserIdentityList,
  deleteIdentityMiloapisComV1Alpha1Session,
  listIdentityMiloapisComV1Alpha1Passkey,
  listIdentityMiloapisComV1Alpha1Session,
  listIdentityMiloapisComV1Alpha1UserIdentity,
  readIdentityMiloapisComV1Alpha1Session,
} from '@/modules/control-plane/identity';
import { client } from '@/modules/control-plane/shared/client.gen';
import { logger } from '@/modules/logger';
import { getUserScopedBase } from '@/resources/base/utils';
import { mapApiError } from '@/utils/errors/error-mapper';

export const userKeys = {
  all: ['users'] as const,
  details: () => [...userKeys.all, 'detail'] as const,
  detail: (userId: string) => [...userKeys.details(), userId] as const,
  identities: (userId: string) => [...userKeys.all, 'identities', userId] as const,
  activeSessions: (userId: string) => [...userKeys.all, 'activeSessions', userId] as const,
  passkeys: (userId: string) => [...userKeys.all, 'passkeys', userId] as const,
};

const SERVICE_NAME = 'UserService';

export function createUserService() {
  return {
    /**
     * Get user details by user ID
     */
    async get(userId: string): Promise<User> {
      const startTime = Date.now();

      try {
        const response = await client.get({
          url: `/apis/iam.miloapis.com/v1alpha1/users/${userId}`,
          responseType: 'json',
        });

        const user = toUser(response.data as ComMiloapisIamV1Alpha1User);

        logger.service(SERVICE_NAME, 'get', {
          input: { userId },
          duration: Date.now() - startTime,
        });

        return user;
      } catch (error) {
        logger.error(`${SERVICE_NAME}.get failed`, error as Error);
        throw mapApiError(error);
      }
    },

    /**
     * Update user profile
     */
    async update(userId: string, input: UserSchema): Promise<User> {
      const startTime = Date.now();

      try {
        const payload = toUpdateUserPayload(input);

        const response = await client.patch({
          url: `/apis/iam.miloapis.com/v1alpha1/users/${userId}`,
          headers: {
            'Content-Type': 'application/merge-patch+json',
          },
          query: {
            fieldManager: 'datum-cloud-portal',
          },
          body: payload,
          responseType: 'json',
        });

        const user = toUser(response.data as ComMiloapisIamV1Alpha1User);

        logger.service(SERVICE_NAME, 'update', {
          input: { userId },
          duration: Date.now() - startTime,
        });

        return user;
      } catch (error) {
        logger.error(`${SERVICE_NAME}.update failed`, error as Error);
        throw mapApiError(error);
      }
    },

    /**
     * Delete user account
     */
    async delete(userId: string): Promise<User> {
      const startTime = Date.now();

      try {
        const response = await client.delete({
          url: `/apis/iam.miloapis.com/v1alpha1/users/${userId}`,
          responseType: 'json',
        });

        const user = toUser(response.data as ComMiloapisIamV1Alpha1User);

        logger.service(SERVICE_NAME, 'delete', {
          input: { userId },
          duration: Date.now() - startTime,
        });

        return user;
      } catch (error) {
        logger.error(`${SERVICE_NAME}.delete failed`, error as Error);
        throw mapApiError(error);
      }
    },

    /**
     * Update user preferences
     */
    async updatePreferences(userId: string, input: UpdateUserPreferencesInput): Promise<User> {
      const startTime = Date.now();

      try {
        const payload = toUpdateUserPreferencesPayload(input);

        const response = await client.patch({
          url: `/apis/iam.miloapis.com/v1alpha1/users/${userId}`,
          headers: {
            'Content-Type': 'application/merge-patch+json',
          },
          query: {
            fieldManager: 'datum-cloud-portal',
          },
          body: payload,
          responseType: 'json',
        });

        const user = toUser(response.data as ComMiloapisIamV1Alpha1User);

        logger.service(SERVICE_NAME, 'updatePreferences', {
          input: { userId },
          duration: Date.now() - startTime,
        });

        return user;
      } catch (error) {
        logger.error(`${SERVICE_NAME}.updatePreferences failed`, error as Error);
        throw mapApiError(error);
      }
    },

    /**
     * Get user identity by user ID
     */
    async getUserIdentity(userId: string): Promise<UserIdentity[]> {
      const startTime = Date.now();

      try {
        const response = await listIdentityMiloapisComV1Alpha1UserIdentity({
          baseURL: getUserScopedBase(userId),
        });

        logger.service(SERVICE_NAME, 'getUserIdentity', {
          input: { userId },
          duration: Date.now() - startTime,
        });

        return toUserIdentityList(
          response.data as GoMiloapisComMiloPkgApisIdentityV1Alpha1UserIdentityList
        );
      } catch (error) {
        logger.error(`${SERVICE_NAME}.getUserIdentity failed`, error as Error);
        throw mapApiError(error);
      }
    },

    async getPasskeys(userId: string): Promise<Passkey[]> {
      const startTime = Date.now();

      try {
        const response = await listIdentityMiloapisComV1Alpha1Passkey({
          baseURL: getUserScopedBase(userId),
        });

        logger.service(SERVICE_NAME, 'getPasskeys', {
          input: { userId },
          duration: Date.now() - startTime,
        });

        return toPasskeyList(response.data as GoMiloapisComMiloPkgApisIdentityV1Alpha1PasskeyList);
      } catch (error) {
        logger.error(`${SERVICE_NAME}.getPasskeys failed`, error as Error);
        throw mapApiError(error);
      }
    },

    /**
     * Get User Active Sessions
     */

    async getUserActiveSessions(userId: string): Promise<UserActiveSession[]> {
      const startTime = Date.now();

      try {
        const response = await listIdentityMiloapisComV1Alpha1Session({
          baseURL: getUserScopedBase(userId),
        });

        logger.service(SERVICE_NAME, 'getUserActiveSessions', {
          input: { userId },
          duration: Date.now() - startTime,
        });

        return toUserActiveSessionList(
          response.data as GoMiloapisComMiloPkgApisIdentityV1Alpha1SessionList
        );
      } catch (error) {
        logger.error(`${SERVICE_NAME}.getUserActiveSessions failed`, error as Error);
        throw mapApiError(error);
      }
    },

    /**
     * Get one session by ID. The gateway has no single-session query, so this
     * reads the identity API through the user-scoped control-plane path.
     */
    async getUserActiveSession(userId: string, sessionId: string): Promise<UserActiveSession> {
      const startTime = Date.now();

      try {
        const response = await readIdentityMiloapisComV1Alpha1Session({
          baseURL: getUserScopedBase(userId),
          path: { name: sessionId },
        });

        logger.service(SERVICE_NAME, 'getUserActiveSession', {
          input: { userId },
          duration: Date.now() - startTime,
        });

        return toUserActiveSession(
          response.data as GoMiloapisComMiloPkgApisIdentityV1Alpha1Session
        );
      } catch (error) {
        logger.error(`${SERVICE_NAME}.getUserActiveSession failed`, error as Error);
        throw mapApiError(error);
      }
    },

    async revokeUserActiveSession(userId: string, sessionId: string): Promise<void> {
      const startTime = Date.now();

      try {
        await deleteIdentityMiloapisComV1Alpha1Session({
          baseURL: getUserScopedBase(userId),
          path: {
            name: sessionId,
          },
        });

        logger.service(SERVICE_NAME, 'revokeUserActiveSession', {
          input: { userId },
          duration: Date.now() - startTime,
        });
      } catch (error) {
        logger.error(`${SERVICE_NAME}.revokeUserActiveSession failed`, error as Error);
        throw mapApiError(error);
      }
    },
  };
}

export type UserService = ReturnType<typeof createUserService>;
