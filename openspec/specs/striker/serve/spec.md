# striker/serve Specification

## Purpose

How `striker serve` runs on the person's computer: whom it answers, when it builds its reports, that one relay runs per user, and that it ends with its task.

## Requirements

### Requirement: Only the person's own requests are answered
`striker serve` SHALL listen on a loopback address only and SHALL answer 403 to a request whose `Host` header does not name its listener (its address, or `localhost`, on the listen port) and to a request that a browser marks as coming from another site (`Sec-Fetch-Site` other than `same-origin` or `none`).

#### Scenario: A web page points an image at the port
- **WHEN** a page on another site makes the browser request `http://127.0.0.1:7522/repo?machine=remote1&path=/srv/alpha`
- **THEN** the request gets 403 and no git or hc call is made

#### Scenario: The LCARS mod and the address bar
- **WHEN** the LCARS mod, `curl`, or the person through the browser's address bar asks
- **THEN** the request is answered

#### Scenario: A listener on another loopback address
- **WHEN** serve was started with `--addr [::1]:7522`
- **THEN** a request with `Host: [::1]:7522` is answered

### Requirement: Reports rest when nobody reads them
`striker serve` SHALL rebuild `/status` and `/crew` on its interval only while they were asked for within the last three intervals, and SHALL build a report anew before it answers when the one it has is older than that.

#### Scenario: Herdr is closed
- **WHEN** nothing asked for `/status` for a minute
- **THEN** serve starts no hc call for the reports

#### Scenario: The first ask after a pause
- **WHEN** `/status` is asked for after an hour without an ask
- **THEN** the answer is a report built then

### Requirement: One relay per user
Only one `striker serve` of a user SHALL carry out requests: it holds a lock beside the ledger, and a serve that cannot take it SHALL serve the reports and the Bridge only. A serve that cannot bind its port SHALL end before it starts anything.

#### Scenario: A second serve on another port
- **WHEN** `striker serve --addr 127.0.0.1:7600` starts while the user's serve runs
- **THEN** it says `relay off` and carries out no request

#### Scenario: The port is taken
- **WHEN** a second `striker serve` starts on the port of the running one
- **THEN** it ends with an error and has started no relay tick, no watch and no hc process

### Requirement: serve ends with its task on Windows
On Windows `striker serve` SHALL end when the console host that started it ends.

#### Scenario: The scheduled task is stopped
- **WHEN** `Stop-ScheduledTask -TaskName Striker` ends the console host
- **THEN** `striker serve` ends, and `Start-ScheduledTask -TaskName Striker` starts a serve that listens on the port

#### Scenario: Started from a shell
- **WHEN** `striker serve` was started from a shell that then exits
- **THEN** it runs on
