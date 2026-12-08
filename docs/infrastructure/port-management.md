# Local port

| Service | Purpose | Port | Protocol | Interface |
| --- | --- | --- | --- | --- |
| Next Block | Web client, data relay and standings | 4181 | HTTP and SSE | 127.0.0.1 |

Development and production-mode previews use the same port. Set `PORT` to run a second copy. The Docker command in the project README publishes only the local loopback interface.
