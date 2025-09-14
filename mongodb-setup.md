# MongoDB Replica Set Setup

This Docker Compose configuration sets up a MongoDB replica set with 1 node for development and testing.

## Services

- **mongodb**: Single MongoDB node (port 27017)
- **mongo-init**: Initialization service that configures the replica set

## Usage

### Start the services

```bash
docker-compose up -d
```

### Check replica set status

```bash
docker exec -it mongodb mongosh --eval "rs.status()"
```

### Connect to MongoDB

```bash
# Connect to MongoDB
docker exec -it mongodb mongosh -u admin -p password

# Or connect from your application
mongodb://admin:password@localhost:27017/?replicaSet=rs0&authSource=admin
```

### Stop the services

```bash
docker-compose down
```

### Clean up (remove volumes)

```bash
docker-compose down -v
```

## Environment Variables

For your NestJS application, use this connection string:

```
MONGODB_URI=mongodb://admin:password@localhost:27017/?replicaSet=rs0&authSource=admin
```

## Notes

- The replica set is automatically initialized when the containers start
- Data is persisted in Docker volumes
- The single node is configured with authentication (admin/password)
- This is a minimal replica set setup suitable for development
