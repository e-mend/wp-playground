import { PrismaClient } from '@prisma/client';
import { proto } from 'baileys';
import type {
  AuthenticationCreds,
  AuthenticationState,
  SignalDataTypeMap,
} from 'baileys';
import { initAuthCreds } from 'baileys';

const prisma = new PrismaClient();

export const useMongoDBAuthState = async (
  sessionId: string,
): Promise<{
  state: AuthenticationState;
  saveCreds: (creds: AuthenticationCreds) => Promise<void>;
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
      return result ? (JSON.parse(result.value) as unknown) : null;
    } catch {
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

  const getCreds = async (): Promise<AuthenticationCreds> => {
    try {
      const result = await readData('creds', 'main');
      return result ? (result as AuthenticationCreds) : initAuthCreds();
    } catch {
      return initAuthCreds();
    }
  };

  const saveCreds = async (creds: AuthenticationCreds): Promise<void> => {
    // Get existing credentials to merge with new ones
    const existingCreds = await readData('creds', 'main');

    // Merge existing credentials with new ones, only updating fields that are present
    const mergedCreds = existingCreds ? { ...existingCreds, ...creds } : creds;

    // Filter out undefined values to avoid storing them
    const filteredCreds = Object.fromEntries(
      Object.entries(mergedCreds).filter(([_, value]) => value !== undefined),
    );

    await writeData(filteredCreds, 'creds', 'main');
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
  };
};
