# Licensing

Arken Bot (project name OpenArkenBot) is open source under the
[Apache License 2.0](LICENSE).

## Origin

Arken Bot is a fork of [OpenMausBot](https://github.com/milind-soni/OpenMausBot),
Copyright 2026 Milind Soni and OpenMausBot contributors, used under the Apache
License 2.0. The fork renames the product and removes the upstream
`enterprise/` directory; [NOTICE](NOTICE) records the changes and carries the
original notices unchanged.

## No enterprise layer

Upstream ships an `enterprise/` folder under its own source-available license,
which does not permit redistribution or white-labelling. This fork does not
include it. What remains is the open-source edition: the server reports
`{"edition":"oss"}` and ordinary standalone operation is unchanged. A workspace
explicitly configured for hosted sign-in refuses remote access without that
optional adapter. Code and documentation that still mention `enterprise/`
describe the upstream hook point, which stays empty here.

## Contributions

Contribute under Apache 2.0. No DCO sign-off or CLA is required. Submit only
code you wrote or have the right to contribute.

## Third-party components and trademarks

Bundled third-party software keeps its own licenses; notices, license texts,
source locations and the SBOM are listed in [NOTICE](NOTICE) and
[`third_party/`](third_party/).

The optional WhatsApp console runs [Evolution API](https://github.com/EvolutionAPI/evolution-api),
by Evolution Foundation, from its own published image and unchanged. It is
licensed under the Apache License 2.0 with additional conditions: its console
keeps its logo and copyright, and ArkenBot says that it uses Evolution API in
Settings and in [docs/whatsapp.md](docs/whatsapp.md).

The OpenMausBot and MausBot names and the mascot are trademarks of Supamaus
Software Private Limited. The Apache License does not grant trademark rights
(section 6), which is why this fork carries its own name. Arken Bot is not
affiliated with or endorsed by OpenMausBot or its maintainer.
