# Mesh Automation

To use, configure the required environment variables (see `example.env`).
Will parse automations from Home Assistant over the it's WebSocket & REST API, automatically listening for changes.
Can also parse in automations from a volume mounted directory at `/app/automations` which may contain the custom [txt](examples/example.txt) format or a [yaml](examples/example.yaml) such as `automations.yaml` from Home Assistant.