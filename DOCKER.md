# Docker Setup Guide

This document provides instructions for running the WhatsApp Playground application using Docker.

## Prerequisites

- Docker Engine 20.10 or higher
- Docker Compose 2.0 or higher

## Quick Start

### Production Deployment

```bash
# Start all services (MongoDB + App)
docker-compose up -d

# View application logs
docker-compose logs -f app

# View MongoDB logs
docker-compose logs -f mongodb

# Check service status
docker-compose ps

# Stop all services
docker-compose down
```

### Development Mode

Development mode includes hot-reload and volume mounting for live code changes:

```bash
# Start in development mode
docker-compose -f docker-compose.yml -f docker-compose.dev.yml up -d

# View logs
docker-compose logs -f app

# Stop services
docker-compose -f docker-compose.yml -f docker-compose.dev.yml down
```

## Services

### MongoDB
- **Port**: 27017
- **Replica Set**: rs0
- **Username**: admin
- **Password**: password (change in production!)
- **Database**: wp-playground

### Application
- **Port**: 3000
- **Container**: wp-playground-app

## Common Commands

### Managing the Application

```bash
# Rebuild the application image
docker-compose build app

# Restart only the app service
docker-compose restart app

# View real-time logs
docker-compose logs -f app

# Execute commands inside the app container
docker-compose exec app sh

# Stop and remove all containers + volumes (⚠️ deletes data)
docker-compose down -v
```

### Prisma Database Operations

```bash
# Push Prisma schema to database
docker-compose exec app npx prisma db push

# Generate Prisma Client
docker-compose exec app npx prisma generate

# Open Prisma Studio (make sure port 5555 is available)
docker-compose exec app npx prisma studio

# View database migrations status
docker-compose exec app npx prisma migrate status
```

### MongoDB Operations

```bash
# Connect to MongoDB shell
docker-compose exec mongodb mongosh -u admin -p password --authenticationDatabase admin

# Backup database
docker-compose exec mongodb mongodump --uri="mongodb://admin:password@localhost:27017/wp-playground?authSource=admin"

# Check replica set status
docker-compose exec mongodb mongosh -u admin -p password --authenticationDatabase admin --eval "rs.status()"
```

## Troubleshooting

### MongoDB Connection Issues

If the app can't connect to MongoDB:

```bash
# Check if MongoDB is healthy
docker-compose ps

# Verify replica set is initialized
docker-compose exec mongodb mongosh -u admin -p password --authenticationDatabase admin --eval "rs.status()"

# Restart MongoDB and reinitialize
docker-compose restart mongodb mongo-init
```

### Application Won't Start

```bash
# Check application logs
docker-compose logs app

# Rebuild without cache
docker-compose build --no-cache app

# Remove old containers and volumes
docker-compose down -v
docker-compose up -d
```

### Port Already in Use

If port 3000 or 27017 is already in use:

```bash
# Find process using the port (Linux/Mac)
sudo lsof -i :3000
sudo lsof -i :27017

# Kill the process
kill -9 <PID>

# Or change the port in docker-compose.yml
# For example: "3001:3000" instead of "3000:3000"
```

## Environment Variables

Create a `.env` file in the project root:

```env
# Database
DATABASE_URL=mongodb://admin:password@mongodb:27017/wp-playground?authSource=admin&replicaSet=rs0

# Application
NODE_ENV=production
PORT=3000

# Add other environment variables as needed
```

## Production Considerations

1. **Change default MongoDB credentials** in `docker-compose.yml`
2. **Use environment variables** for sensitive data (don't commit `.env`)
3. **Set up volume backups** for MongoDB data
4. **Configure resource limits** in docker-compose:
   ```yaml
   deploy:
     resources:
       limits:
         cpus: '1'
         memory: 1G
   ```
5. **Use Docker secrets** for production deployments
6. **Enable MongoDB authentication** properly
7. **Set up SSL/TLS** for MongoDB connections

## Network

All services run on the `mongodb-network` bridge network, allowing inter-container communication using service names as hostnames.

## Volumes

- `mongodb_data`: Stores MongoDB database files
- `mongodb_config`: Stores MongoDB configuration

To back up volumes:

```bash
# Create backup
docker run --rm -v mongodb_data:/data -v $(pwd):/backup alpine tar czf /backup/mongodb_backup.tar.gz /data

# Restore backup
docker run --rm -v mongodb_data:/data -v $(pwd):/backup alpine tar xzf /backup/mongodb_backup.tar.gz -C /
```

## Health Checks

MongoDB includes health checks to ensure it's ready before the app starts:

```yaml
healthcheck:
  test: echo 'db.runCommand("ping").ok' | mongosh localhost:27017/test --quiet
  interval: 10s
  timeout: 5s
  retries: 5
```

The application waits for:
1. MongoDB to be healthy
2. Replica set initialization to complete

## Additional Resources

- [Docker Documentation](https://docs.docker.com/)
- [Docker Compose Documentation](https://docs.docker.com/compose/)
- [MongoDB Docker Hub](https://hub.docker.com/_/mongo)
- [Prisma with Docker](https://www.prisma.io/docs/guides/deployment/deployment-guides/deploying-to-docker)
