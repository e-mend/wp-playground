# Baileys Prisma Authentication

This project implements a Prisma-based authentication system for Baileys WhatsApp Web API, replacing the default file-based `useMultiFileAuthState` with a database-backed solution.

## Features

- **Database Storage**: Authentication state is stored in MongoDB using Prisma
- **Session Management**: Support for multiple WhatsApp sessions
- **Automatic Persistence**: Credentials are automatically saved when they change
- **Session Cleanup**: Easy deletion of sessions and their associated data
- **NestJS Integration**: Fully integrated with NestJS dependency injection

## Database Schema

The authentication state is stored in the `BaileysAuthState` model:

```prisma
model BaileysAuthState {
  id        String   @id @default(auto()) @map("_id") @db.ObjectId
  sessionId String   @unique
  creds     String   // JSON string of credentials
  keys      String   // JSON string of keys
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  @@map("baileys_auth_states")
}
```

## Usage

### 1. Setup Database

First, make sure your `.env` file has the correct `DATABASE_URL`:

```env
DATABASE_URL="mongodb://localhost:27017/wp-playground"
```

Then run Prisma migrations:

```bash
npx prisma generate
npx prisma db push
```

### 2. Basic Usage

```typescript
import { BaileysAuthService } from './auth/baileys-auth.service';

// In your service or controller
constructor(private readonly authService: BaileysAuthService) {}

// Create authentication state for a session
const { state, saveCreds } = await this.authService.usePrismaAuthState('my-session');

// Use with Baileys
const socket = makeWASocket({
  auth: state,
  // ... other options
});

// Save credentials when they change
socket.ev.on('creds.update', saveCreds);
```

### 3. Simple Example

```typescript
import { WhatsAppExampleService } from './examples/whatsapp-example.service';

// In your service or controller
constructor(private readonly whatsappService: WhatsAppExampleService) {}

// Connect to WhatsApp
await this.whatsappService.connectToWhatsApp('my-session');

// Send a message
await this.whatsappService.sendMessage('1234567890@s.whatsapp.net', 'Hello World!');

// Get all sessions
const sessions = await this.whatsappService.getAllSessions();

// Delete a session
await this.whatsappService.deleteSession('my-session');
```

### 4. Using WPClient

The `WPClient` class provides a higher-level interface:

```typescript
import { WPClientService } from './client/wp-client.service';

// In your service or controller
constructor(private readonly wpClientService: WPClientService) {}

// Create a new client
const client = await this.wpClientService.createClient('my-session');

// Get the socket
const socket = client.getSocket();

// Logout and cleanup
await client.logout();
```

### 5. API Endpoints

The project includes REST API endpoints for managing WhatsApp sessions:

- `POST /whatsapp/connect/:sessionId` - Connect a new session
- `GET /whatsapp/sessions` - Get all active sessions
- `GET /whatsapp/client/:sessionId` - Get client information
- `DELETE /whatsapp/session/:sessionId` - Delete a session

## Key Components

### BaileysAuthService

The core service that manages authentication state:

- `usePrismaAuthState(sessionId)`: Returns authentication state and save function
- `deleteAuthState(sessionId)`: Removes authentication data for a session
- `getAllSessions()`: Lists all stored sessions

### WPClient

A wrapper around Baileys socket with session management:

- `initialize()`: Sets up the socket with Prisma authentication
- `getSocket()`: Returns the Baileys socket
- `logout()`: Logs out and cleans up session data

### WPClientService

Service for managing multiple WhatsApp clients:

- `createClient(sessionId)`: Creates or retrieves a client
- `getClient(sessionId)`: Gets an existing client
- `removeClient(sessionId)`: Removes a client
- `deleteSession(sessionId)`: Deletes session data

## Migration from useMultiFileAuthState

Replace this:

```typescript
const { state, saveCreds } = await useMultiFileAuthState('auth_info_baileys');
```

With this:

```typescript
const { state, saveCreds } =
  await this.authService.usePrismaAuthState('my-session');
```

## Benefits

1. **Scalability**: Database storage scales better than file-based storage
2. **Multi-instance**: Multiple application instances can share the same authentication state
3. **Backup**: Authentication data is included in database backups
4. **Querying**: Easy to query and manage sessions programmatically
5. **Security**: Better control over authentication data access

## Environment Variables

Make sure to set up your environment variables:

```env
DATABASE_URL="mongodb://localhost:27017/wp-playground"
PORT=3000
```

## Running the Application

```bash
# Install dependencies
npm install

# Generate Prisma client
npx prisma generate

# Push database schema
npx prisma db push

# Start the application
npm run start:dev
```

The application will be available at `http://localhost:3000` with the WhatsApp management endpoints at `/whatsapp/*`.
