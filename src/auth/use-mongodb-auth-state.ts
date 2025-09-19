import { PrismaClient } from '@prisma/client';
import { proto } from 'baileys';
import type {
  AuthenticationCreds,
  AuthenticationState,
  SignalDataTypeMap,
} from 'baileys';
import { initAuthCreds } from 'baileys';
import { Logger } from '@nestjs/common';

const prisma = new PrismaClient();

// Helper function to recursively convert Buffer-like objects back to actual Buffers
const restoreBuffers = (obj: any): any => {
  if (obj && typeof obj === 'object') {
    // Check if this is a serialized Buffer object
    if (obj.type === 'Buffer' && Array.isArray(obj.data)) {
      return Buffer.from(obj.data);
    }

    // Recursively process arrays
    if (Array.isArray(obj)) {
      return obj.map(restoreBuffers);
    }

    // Recursively process objects
    const restored: any = {};
    for (const [key, value] of Object.entries(obj)) {
      restored[key] = restoreBuffers(value);
    }
    return restored;
  }

  return obj;
};

export const clearSessionData = async (sessionId: string): Promise<void> => {
  Logger.log(`Clearing session data for: ${sessionId}`);
  try {
    await prisma.baileysAuthKey.deleteMany({
      where: {
        sessionId,
      },
    });
    Logger.log('Session data cleared successfully');
  } catch (error) {
    Logger.error('Error clearing session data:', error);
  }
};

export const useMongoDBAuthState = async (
  sessionId: string,
): Promise<{
  state: AuthenticationState;
  saveCreds: (creds: AuthenticationCreds) => Promise<void>;
  clearSession: () => Promise<void>;
}> => {
  const writeData = async (data: unknown, keyType: string, keyId: string) => {
    const value = JSON.stringify(data);
    await prisma.baileysAuthKey.upsert({
      where: {
        sessionId_keyType_keyId: {
          sessionId,
          keyType,
          keyId,
        },
      },
      update: {
        value,
        updatedAt: new Date(),
      },
      create: {
        sessionId,
        keyType,
        keyId,
        value,
      },
    });
  };

  const readData = async (keyType: string, keyId: string) => {
    try {
      const result = await prisma.baileysAuthKey.findUnique({
        where: {
          sessionId_keyType_keyId: {
            sessionId,
            keyType,
            keyId,
          },
        },
      });
      if (result) {
        const parsed = JSON.parse(result.value);
        // Restore Buffer objects from their serialized form
        return restoreBuffers(parsed);
      }
      return null;
    } catch (error) {
      Logger.error(`Error reading data for ${keyType}:${keyId}:`, error);
      return null;
    }
  };

  const removeData = async (keyType: string, keyId: string) => {
    try {
      await prisma.baileysAuthKey.delete({
        where: {
          sessionId_keyType_keyId: {
            sessionId,
            keyType,
            keyId,
          },
        },
      });
    } catch {
      return;
    }
  };

  const validateAndRepairCreds = (
    creds: AuthenticationCreds,
  ): AuthenticationCreds => {
    // Check if essential fields are present
    if (!creds.noiseKey || !creds.noiseKey.public || !creds.noiseKey.private) {
      Logger.warn(
        'NoiseKey is missing or incomplete, regenerating credentials',
      );
      return initAuthCreds();
    }

    // Check if the keys are actual Buffer instances
    if (
      !Buffer.isBuffer(creds.noiseKey.public) ||
      !Buffer.isBuffer(creds.noiseKey.private)
    ) {
      Logger.warn(
        'NoiseKey public/private keys are not Buffer instances, regenerating credentials',
      );
      return initAuthCreds();
    }

    if (!creds.signedIdentityKey || !creds.signedPreKey) {
      Logger.warn(
        'Identity key or pre-key is missing, regenerating credentials',
      );
      return initAuthCreds();
    }

    // Check if signed identity key is a Buffer
    if (
      creds.signedIdentityKey.public &&
      !Buffer.isBuffer(creds.signedIdentityKey.public)
    ) {
      Logger.warn(
        'SignedIdentityKey public key is not a Buffer instance, regenerating credentials',
      );
      return initAuthCreds();
    }

    return creds;
  };

  const getCreds = async (): Promise<AuthenticationCreds> => {
    try {
      const result = await readData('creds', 'main');
      if (result) {
        const creds = validateAndRepairCreds(result as AuthenticationCreds);

        // If creds were regenerated, save them
        if (creds !== result) {
          Logger.log('Saved repaired credentials to database');
          await writeData(creds, 'creds', 'main');
        }

        return creds;
      }

      Logger.log('No existing credentials found, creating new ones');
      const newCreds = initAuthCreds();
      await writeData(newCreds, 'creds', 'main');
      return newCreds;
    } catch (error) {
      Logger.error('Error getting credentials:', error);
      return initAuthCreds();
    }
  };

  const saveCreds = async (creds: AuthenticationCreds): Promise<void> => {
    Logger.debug(`Saving credentials for session: ${sessionId}`);

    // Get existing credentials to merge with new ones
    const existingCreds = await readData('creds', 'main');

    let mergedCreds: AuthenticationCreds;

    if (existingCreds) {
      // Create a new object merging existing with new credentials
      mergedCreds = {
        ...existingCreds,
        ...Object.fromEntries(
          Object.entries(creds).filter(([_, value]) => value !== undefined),
        ),
      } as AuthenticationCreds;
    } else {
      mergedCreds = creds;
    }

    // Validate the merged credentials before saving
    const validatedCreds = validateAndRepairCreds(mergedCreds);

    // Filter out undefined values to avoid storing them
    const filteredCreds = Object.fromEntries(
      Object.entries(validatedCreds).filter(
        ([_, value]) => value !== undefined,
      ),
    );

    await writeData(filteredCreds, 'creds', 'main');
    Logger.debug('Credentials saved successfully');
  };

  const creds: AuthenticationCreds = await getCreds();

  return {
    state: {
      creds,
      keys: {
        get: async (type, ids) => {
          const data: { [_: string]: SignalDataTypeMap[typeof type] } = {};
          await Promise.all(
            ids.map(async (id) => {
              let value = await readData(type, id);
              if (type === 'app-state-sync-key' && value) {
                value = proto.Message.AppStateSyncKeyData.create(value);
              }
              data[id] = value as SignalDataTypeMap[typeof type];
            }),
          );
          return data;
        },
        set: async (data) => {
          const tasks: Promise<void>[] = [];
          for (const category in data) {
            for (const id in data[category as keyof SignalDataTypeMap]) {
              const value = data[category as keyof SignalDataTypeMap]![id];
              tasks.push(
                value
                  ? writeData(value, category, id)
                  : removeData(category, id),
              );
            }
          }
          await Promise.all(tasks);
        },
      },
    },
    saveCreds: async (creds: AuthenticationCreds) => {
      return saveCreds(creds);
    },
    clearSession: async () => {
      return clearSessionData(sessionId);
    },
  };
};
