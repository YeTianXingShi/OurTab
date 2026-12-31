.PHONY: build test dev-backend dev-frontend clean

build:
	npm --prefix frontend run build
	go build -o bin/ourtab ./cmd/server

test:
	go test -v ./...

dev-backend:
	DATA_DIR=./data PORT=8080 go run ./cmd/server

dev-frontend:
	npm --prefix frontend run dev

clean:
	rm -rf bin/
