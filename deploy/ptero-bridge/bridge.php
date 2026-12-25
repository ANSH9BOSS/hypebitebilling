<?php
declare(strict_types=1);

/**
 * HypeBite Local Pterodactyl Integration Bridge
 *
 * - Listens ONLY on a restricted Unix domain socket (never TCP/HTTP).
 * - Authenticates callers via OS socket permissions (0660 www-data:hypebite)
 *   AND a timing-safe shared token file (/etc/hypebite-ptero-bridge/bridge.token).
 * - Strictly allowlisted operations calling Pterodactyl's native Laravel services.
 * - Zero arbitrary SQL, shell execution, eval, or unrestricted Artisan commands.
 * - Lives outside /var/www/pterodactyl so panel upgrades stay safe.
 */

$panelRoot = getenv('PTERO_PANEL_ROOT') ?: '/var/www/pterodactyl';
$socketPath = getenv('PTERO_BRIDGE_SOCKET') ?: '/run/hypebite-ptero-bridge/bridge.sock';
$tokenFile = getenv('PTERO_BRIDGE_TOKEN_FILE') ?: '/etc/hypebite-ptero-bridge/bridge.token';
$socketGroup = getenv('PTERO_BRIDGE_GROUP') ?: 'hypebite';

if (!is_file($panelRoot . '/vendor/autoload.php') || !is_file($panelRoot . '/bootstrap/app.php')) {
    fwrite(STDERR, "[bridge] Panel installation not found at {$panelRoot}\n");
    exit(1);
}

$expectedToken = is_file($tokenFile) ? trim((string) file_get_contents($tokenFile)) : '';
if (strlen($expectedToken) < 24) {
    fwrite(STDERR, "[bridge] Bridge token missing or too short at {$tokenFile}\n");
    exit(1);
}

require $panelRoot . '/vendor/autoload.php';
$app = require $panelRoot . '/bootstrap/app.php';
$kernel = $app->make(Illuminate\Contracts\Console\Kernel::class);
$kernel->bootstrap();

require_once __DIR__.'/PanelAccess.php';
use HypeBite\PanelAccess;
use Illuminate\Support\Str;
use Pterodactyl\Models\Allocation;
use Pterodactyl\Models\Egg;
use Pterodactyl\Models\Location;
use Pterodactyl\Models\Nest;
use Pterodactyl\Models\Node;
use Pterodactyl\Models\Server;
use Pterodactyl\Models\User;
use Pterodactyl\Repositories\Wings\DaemonCommandRepository;
use Pterodactyl\Repositories\Wings\DaemonPowerRepository;
use Pterodactyl\Repositories\Wings\DaemonServerRepository;
use Pterodactyl\Services\Servers\BuildModificationService;
use Pterodactyl\Services\Servers\ReinstallServerService;
use Pterodactyl\Services\Servers\ServerCreationService;
use Pterodactyl\Services\Servers\SuspensionService;
use Pterodactyl\Services\Users\UserCreationService;

function formatNode(Node $n): array {
    $totalAllocs = Allocation::where('node_id', $n->id)->count();
    $freeAllocs = Allocation::where('node_id', $n->id)->whereNull('server_id')->count();
    $serverCount = Server::where('node_id', $n->id)->count();
    $allocatedMem = (int) Server::where('node_id', $n->id)->sum('memory');
    $allocatedDisk = (int) Server::where('node_id', $n->id)->sum('disk');
    $effectiveMaxMem = (int) floor($n->memory * (1 + max(0, (int) $n->memory_overallocate) / 100));
    $effectiveMaxDisk = (int) floor($n->disk * (1 + max(0, (int) $n->disk_overallocate) / 100));
    return [
        'id' => (int) $n->id,
        'uuid' => (string) $n->uuid,
        'name' => (string) $n->name,
        'locationId' => (int) $n->location_id,
        'fqdn' => (string) $n->fqdn,
        'scheme' => (string) $n->scheme,
        'maintenanceMode' => (bool) $n->maintenance_mode,
        'memoryMb' => (int) $n->memory,
        'memoryOverallocatePct' => (int) $n->memory_overallocate,
        'effectiveMaxMemoryMb' => $effectiveMaxMem,
        'diskMb' => (int) $n->disk,
        'diskOverallocatePct' => (int) $n->disk_overallocate,
        'effectiveMaxDiskMb' => $effectiveMaxDisk,
        'allocatedMemoryMb' => $allocatedMem,
        'allocatedDiskMb' => $allocatedDisk,
        'freeMemoryMb' => max(0, $effectiveMaxMem - $allocatedMem),
        'freeDiskMb' => max(0, $effectiveMaxDisk - $allocatedDisk),
        'serverCount' => $serverCount,
        'freeAllocations' => $freeAllocs,
        'totalAllocations' => $totalAllocs,
    ];
}

function formatServer(Server $s): array {
    $alloc = $s->allocation;
    $address = $alloc ? (($alloc->ip_alias ?: $alloc->ip) . ':' . $alloc->port) : null;
    return [
        'id' => (int) $s->id,
        'uuid' => (string) $s->uuid,
        'identifier' => (string) $s->uuidShort,
        'externalId' => $s->external_id ? (string) $s->external_id : null,
        'name' => (string) $s->name,
        'ownerId' => (int) $s->owner_id,
        'nodeId' => (int) $s->node_id,
        'nestId' => (int) $s->nest_id,
        'eggId' => (int) $s->egg_id,
        'allocationId' => (int) $s->allocation_id,
        'connectionAddress' => $address,
        'status' => $s->status ? (string) $s->status : null,
        'suspended' => $s->isSuspended(),
        'memoryMb' => (int) $s->memory,
        'diskMb' => (int) $s->disk,
        'cpuPercent' => (int) $s->cpu,
        'databaseLimit' => (int) ($s->database_limit ?? 0),
        'backupLimit' => (int) ($s->backup_limit ?? 0),
        'allocationLimit' => (int) ($s->allocation_limit ?? 0),
        'installed' => $s->status !== Server::STATUS_INSTALLING && $s->status !== Server::STATUS_INSTALL_FAILED,
        'installFailed' => $s->status === Server::STATUS_INSTALL_FAILED,
    ];
}

function formatServerEnriched(Server $s): array {
    $base = formatServer($s);
    $owner = $s->user;
    $node = $s->node;
    $loc = $node ? $node->location : null;
    $nest = $s->nest;
    $egg = $s->egg;
    return array_merge($base, [
        'ownerUsername' => $owner ? (string) $owner->username : null,
        'ownerEmail' => $owner ? (string) $owner->email : null,
        'ownerUuid' => $owner ? (string) $owner->uuid : null,
        'ownerRootAdmin' => $owner ? (bool) $owner->root_admin : false,
        'nodeName' => $node ? (string) $node->name : null,
        'locationId' => $loc ? (int) $loc->id : null,
        'locationShort' => $loc ? (string) $loc->short : null,
        'nestName' => $nest ? (string) $nest->name : null,
        'eggName' => $egg ? (string) $egg->name : null,
    ]);
}

function handleAction(string $action, array $params, $app): array {
    switch ($action) {
        case 'ping':
            return [
                'ok' => true,
                'laravelVersion' => $app->version(),
                'phpVersion' => PHP_VERSION,
                'locationsCount' => Location::count(),
                'nodesCount' => Node::count(),
                'nestsCount' => Nest::count(),
                'eggsCount' => Egg::count(),
                'serversCount' => Server::count(),
                'usersCount' => User::count(),
                'freeAllocations' => Allocation::whereNull('server_id')->count(),
                'totalAllocations' => Allocation::count(),
            ];

        case 'locations.list':
            return [
                'locations' => Location::orderBy('id')->get()->map(fn (Location $l) => [
                    'id' => (int) $l->id,
                    'short' => (string) $l->short,
                    'long' => (string) ($l->long ?? ''),
                    'nodeCount' => Node::where('location_id', $l->id)->count(),
                ])->values()->all(),
            ];

        case 'nodes.list':
            return [
                'nodes' => Node::orderBy('id')->get()->map(fn (Node $n) => formatNode($n))->values()->all(),
            ];

        case 'nests.list':
            return [
                'nests' => Nest::with(['eggs' => fn ($q) => $q->orderBy('id')])->orderBy('id')->get()->map(fn (Nest $n) => [
                    'id' => (int) $n->id,
                    'name' => (string) $n->name,
                    'description' => (string) ($n->description ?? ''),
                    'eggs' => $n->eggs->map(fn (Egg $e) => [
                        'id' => (int) $e->id,
                        'nestId' => (int) $e->nest_id,
                        'name' => (string) $e->name,
                        'dockerImage' => (string) $e->docker_image,
                        'dockerImages' => is_array($e->docker_images) ? $e->docker_images : [],
                        'startup' => (string) $e->startup,
                    ])->values()->all(),
                ])->values()->all(),
            ];

        case 'eggs.get':
            $nestId = (int) ($params['nestId'] ?? 0);
            $eggId = (int) ($params['eggId'] ?? 0);
            $egg = Egg::with('variables')->where('id', $eggId)->where('nest_id', $nestId)->first();
            if (!$egg) {
                throw new RuntimeException("Egg {$eggId} not found in nest {$nestId}.");
            }
            return [
                'egg' => [
                    'id' => (int) $egg->id,
                    'nestId' => (int) $egg->nest_id,
                    'name' => (string) $egg->name,
                    'description' => (string) ($egg->description ?? ''),
                    'dockerImage' => (string) $egg->docker_image,
                    'dockerImages' => is_array($egg->docker_images) ? $egg->docker_images : [],
                    'startup' => (string) $egg->startup,
                    'variables' => $egg->variables->map(fn ($v) => [
                        'name' => (string) $v->name,
                        'envVariable' => (string) $v->env_variable,
                        'defaultValue' => (string) $v->default_value,
                        'rules' => (string) $v->rules,
                        'userEditable' => (bool) $v->user_editable,
                    ])->values()->all(),
                ],
            ];

        case 'allocations.list':
            $nodeId = (int) ($params['nodeId'] ?? 0);
            $onlyFree = (bool) ($params['onlyFree'] ?? true);
            $q = Allocation::where('node_id', $nodeId)->orderBy('port');
            if ($onlyFree) {
                $q->whereNull('server_id');
            }
            return [
                'allocations' => $q->limit(250)->get()->map(fn (Allocation $a) => [
                    'id' => (int) $a->id,
                    'nodeId' => (int) $a->node_id,
                    'ip' => (string) $a->ip,
                    'ipAlias' => $a->ip_alias ? (string) $a->ip_alias : null,
                    'port' => (int) $a->port,
                    'assigned' => $a->server_id !== null,
                ])->values()->all(),
            ];

        case 'panel.claim':
            [$user] = PanelAccess::consume('link', (string) ($params['code'] ?? ''));
            if (strtolower($user->email) !== strtolower((string) $params['email'])) {
                throw new RuntimeException('Panel identity mismatch.');
            }
            return ['id' => (int) $user->id, 'username' => $user->username, 'email' => $user->email, 'uuid' => $user->uuid];

        case 'panel.inventory':
        case 'panel.ticket':
            $user = PanelAccess::customer((int) ($params['id'] ?? 0), (string) ($params['email'] ?? ''));
            if (!$user->uuid || ($params['uuid'] ?? '') !== $user->uuid) {
                throw new RuntimeException('Verify panel ownership again.');
            }
            if ($action === 'panel.ticket') {
                $identifier = (string) ($params['identifier'] ?? '');
                $path = PanelAccess::destination($user, $identifier);
                return [
                    'ticket' => PanelAccess::issue('login', $user, $identifier),
                    'destination' => $path,
                    'expiresInSeconds' => 45,
                ];
            }
            $servers = Server::with(['allocation', 'node.location', 'nest', 'egg'])
                ->where('owner_id', $user->id)
                ->orderBy('id')
                ->get();
            return [
                'id' => (int) $user->id,
                'uuid' => (string) $user->uuid,
                'username' => (string) $user->username,
                'email' => (string) $user->email,
                'servers' => $servers->map(fn (Server $s) => formatServerEnriched($s))->values()->all(),
            ];

        case 'users.list':
            $limit = max(1, min(500, (int) ($params['limit'] ?? 200)));
            $offset = max(0, (int) ($params['offset'] ?? 0));
            return [
                'total' => User::count(),
                'users' => User::orderBy('id')->skip($offset)->take($limit)->get()->map(fn (User $u) => [
                    'id' => (int) $u->id,
                    'uuid' => (string) $u->uuid,
                    'username' => (string) $u->username,
                    'email' => (string) $u->email,
                    'externalId' => $u->external_id ? (string) $u->external_id : null,
                    'rootAdmin' => (bool) $u->root_admin,
                    'twoFactorEnabled' => (bool) $u->use_totp,
                    'serverCount' => Server::where('owner_id', $u->id)->count(),
                ])->values()->all(),
            ];

        case 'users.find':
            $userId = (int) ($params['id'] ?? 0);
            $email = strtolower(trim((string) ($params['email'] ?? '')));
            $u = $userId > 0 ? User::find($userId) : ($email !== '' ? User::where('email', $email)->first() : null);
            return [
                'user' => $u ? [
                    'id' => (int) $u->id,
                    'uuid' => (string) $u->uuid,
                    'username' => (string) $u->username,
                    'email' => (string) $u->email,
                    'externalId' => $u->external_id ? (string) $u->external_id : null,
                    'rootAdmin' => (bool) $u->root_admin,
                    'twoFactorEnabled' => (bool) $u->use_totp,
                ] : null,
            ];

        case 'servers.listAll':
            $limit = max(1, min(250, (int) ($params['limit'] ?? 200)));
            $offset = max(0, (int) ($params['offset'] ?? 0));
            $q = Server::with(['allocation', 'user', 'node.location', 'nest', 'egg'])->orderBy('id');
            return [
                'total' => Server::count(),
                'servers' => $q->skip($offset)->take($limit)->get()
                    ->map(fn (Server $s) => formatServerEnriched($s))->values()->all(),
            ];

        case 'servers.details':
            $srvId = (int) ($params['serverId'] ?? 0);
            $identifier = trim((string) ($params['identifier'] ?? ''));
            $srv = $srvId > 0
                ? Server::with(['allocation', 'user', 'node.location', 'nest', 'egg'])->find($srvId)
                : ($identifier !== '' ? Server::with(['allocation', 'user', 'node.location', 'nest', 'egg'])->where('uuidShort', $identifier)->first() : null);
            return ['server' => $srv ? formatServerEnriched($srv) : null];

        case 'users.findOrCreate':
            $extId = trim((string) ($params['externalId'] ?? ''));
            $email = strtolower(trim((string) ($params['email'] ?? '')));
            if ($email === '' || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
                throw new InvalidArgumentException('Valid email is required.');
            }
            $user = $extId !== '' ? User::where('external_id', $extId)->first() : null;
            if (!$user) {
                $user = User::where('email', $email)->first();
            }
            if ($user) {
                if ($user->root_admin || strtolower($user->email) !== $email ||
                    ($user->external_id && $user->external_id !== $extId && ($params['verifiedUuid'] ?? '') !== $user->uuid)) {
                    throw new RuntimeException('Panel identity requires review.');
                }
                return [
                    'id' => (int) $user->id,
                    'uuid' => (string) $user->uuid,
                    'email' => (string) $user->email,
                    'username' => (string) $user->username,
                    'created' => false,
                ];
            }
            $baseUser = preg_replace('/[^a-zA-Z0-9._-]/', '', (string) ($params['username'] ?? '')) ?: ('hb_' . substr(md5($email), 0, 8));
            $username = substr($baseUser, 0, 32);
            if (User::where('username', $username)->exists()) {
                $username = substr($baseUser, 0, 24) . '_' . strtolower(Str::random(5));
            }
            $service = $app->make(UserCreationService::class);
            $created = $service->handle([
                'external_id' => $extId !== '' ? $extId : null,
                'email' => $email,
                'username' => $username,
                'name_first' => substr(trim((string) ($params['firstName'] ?? 'HypeBite')) ?: 'HypeBite', 0, 40),
                'name_last' => substr(trim((string) ($params['lastName'] ?? 'Customer')) ?: 'Customer', 0, 40),
                'root_admin' => false,
            ]);
            return [
                'id' => (int) $created->id,
                'email' => (string) $created->email,
                'username' => (string) $created->username,
                'created' => true, 'uuid' => $created->uuid,
            ];

        case 'servers.find':
            $extId = trim((string) ($params['externalId'] ?? ''));
            $srvId = (int) ($params['serverId'] ?? 0);
            $identifier = trim((string) ($params['identifier'] ?? ''));
            $srv = null;
            if ($extId !== '') {
                $srv = Server::with('allocation')->where('external_id', $extId)->first();
            } elseif ($srvId > 0) {
                $srv = Server::with('allocation')->find($srvId);
            } elseif ($identifier !== '') {
                $srv = Server::with('allocation')->where('uuidShort', $identifier)->first();
            }
            return ['server' => $srv ? formatServer($srv) : null];

        case 'servers.list':
            $limit = max(1, min(100, (int) ($params['limit'] ?? 50)));
            $offset = max(0, (int) ($params['offset'] ?? 0));
            return [
                'total' => Server::count(),
                'servers' => Server::with('allocation')->orderBy('id', 'desc')->skip($offset)->take($limit)->get()
                    ->map(fn (Server $s) => formatServer($s))->values()->all(),
            ];

        case 'servers.create':
            $extId = trim((string) ($params['externalId'] ?? ''));
            if ($extId === '') {
                throw new InvalidArgumentException('externalId is required for idempotent server creation.');
            }
            $existing = Server::with('allocation')->where('external_id', $extId)->first();
            if ($existing) {
                return ['server' => formatServer($existing), 'reused' => true];
            }
            $nodeId = (int) ($params['nodeId'] ?? 0);
            $eggId = (int) ($params['eggId'] ?? 0);
            $ownerId = (int) ($params['ownerId'] ?? 0);
            $allocationId = (int) ($params['allocationId'] ?? 0);
            if ($allocationId <= 0) {
                $free = Allocation::where('node_id', $nodeId)->whereNull('server_id')->orderBy('port')->first();
                if (!$free) {
                    throw new RuntimeException("No free allocations available on node {$nodeId}.");
                }
                $allocationId = (int) $free->id;
            }
            $egg = Egg::with('variables')->findOrFail($eggId);
            $env = [];
            foreach ($egg->variables as $v) {
                $env[$v->env_variable] = (string) $v->default_value;
            }
            if (isset($params['environment']) && is_array($params['environment'])) {
                foreach ($params['environment'] as $k => $val) {
                    $env[(string) $k] = (string) $val;
                }
            }
            $creator = $app->make(ServerCreationService::class);
            $srv = $creator->handle([
                'external_id' => $extId,
                'name' => substr(trim((string) ($params['name'] ?? 'HypeBite Server')), 0, 120),
                'owner_id' => $ownerId,
                'node_id' => $nodeId,
                'allocation_id' => $allocationId,
                'nest_id' => (int) $egg->nest_id,
                'egg_id' => (int) $egg->id,
                'memory' => max(128, (int) ($params['memoryMb'] ?? 2048)),
                'swap' => 0,
                'disk' => max(512, (int) ($params['diskMb'] ?? 10240)),
                'io' => 500,
                'cpu' => max(10, (int) ($params['cpuPercent'] ?? 100)),
                'image' => (string) ($params['dockerImage'] ?? $egg->docker_image),
                'startup' => (string) ($params['startup'] ?? $egg->startup),
                'environment' => $env,
                'database_limit' => max(0, (int) ($params['databases'] ?? 1)),
                'backup_limit' => max(0, (int) ($params['backups'] ?? 2)),
                'allocation_limit' => max(1, (int) ($params['allocationLimit'] ?? 1)),
                'start_on_completion' => (bool) ($params['startOnCompletion'] ?? true),
            ]);
            $srv->load('allocation');
            return ['server' => formatServer($srv), 'reused' => false];

        case 'servers.suspend':
            $srv = Server::findOrFail((int) ($params['serverId'] ?? 0));
            $app->make(SuspensionService::class)->toggle($srv, SuspensionService::ACTION_SUSPEND);
            return ['ok' => true, 'suspended' => true];

        case 'servers.unsuspend':
            $srv = Server::findOrFail((int) ($params['serverId'] ?? 0));
            $app->make(SuspensionService::class)->toggle($srv, SuspensionService::ACTION_UNSUSPEND);
            return ['ok' => true, 'suspended' => false];

        case 'servers.updateBuild':
            $srv = Server::findOrFail((int) ($params['serverId'] ?? 0));
            $data = [
                'allocation_id' => (int) $srv->allocation_id,
                'memory' => max(128, (int) ($params['memoryMb'] ?? $srv->memory)),
                'swap' => (int) $srv->swap,
                'io' => (int) $srv->io,
                'cpu' => max(10, (int) ($params['cpuPercent'] ?? $srv->cpu)),
                'disk' => max(512, (int) ($params['diskMb'] ?? $srv->disk)),
                'database_limit' => max(0, (int) ($params['databases'] ?? $srv->database_limit)),
                'backup_limit' => max(0, (int) ($params['backups'] ?? $srv->backup_limit)),
                'allocation_limit' => max(1, (int) ($params['allocationLimit'] ?? $srv->allocation_limit)),
            ];
            $updated = $app->make(BuildModificationService::class)->handle($srv, $data);
            $updated->load('allocation');
            return ['server' => formatServer($updated)];

        case 'servers.reinstall':
            $srv = Server::findOrFail((int) ($params['serverId'] ?? 0));
            $app->make(ReinstallServerService::class)->handle($srv);
            return ['ok' => true];

        case 'servers.power':
            $srv = Server::findOrFail((int) ($params['serverId'] ?? 0));
            $signal = (string) ($params['signal'] ?? '');
            if (!in_array($signal, ['start', 'stop', 'restart', 'kill'], true)) {
                throw new InvalidArgumentException('Invalid power signal.');
            }
            $app->make(DaemonPowerRepository::class)->setServer($srv)->send($signal);
            return ['ok' => true, 'signal' => $signal];

        case 'servers.command':
            $srv = Server::findOrFail((int) ($params['serverId'] ?? 0));
            $cmd = trim((string) ($params['command'] ?? ''));
            if ($cmd === '' || strlen($cmd) > 500) {
                throw new InvalidArgumentException('Invalid command.');
            }
            $app->make(DaemonCommandRepository::class)->setServer($srv)->send($cmd);
            return ['ok' => true];

        case 'servers.resources':
            $srv = Server::findOrFail((int) ($params['serverId'] ?? 0));
            $details = $app->make(DaemonServerRepository::class)->setServer($srv)->getDetails();
            $util = $details['utilization'] ?? [];
            return [
                'currentState' => (string) ($details['state'] ?? 'unknown'),
                'isSuspended' => (bool) ($details['is_suspended'] ?? $srv->isSuspended()),
                'cpuAbsolute' => (float) ($util['cpu_absolute'] ?? 0),
                'memoryBytes' => (int) ($util['memory_bytes'] ?? 0),
                'diskBytes' => (int) ($util['disk_bytes'] ?? 0),
                'networkRxBytes' => (int) ($util['network']['rx_bytes'] ?? 0),
                'networkTxBytes' => (int) ($util['network']['tx_bytes'] ?? 0),
                'uptimeMs' => (int) ($util['uptime'] ?? 0),
            ];

        default:
            throw new InvalidArgumentException('Unsupported bridge action.');
    }
}

$sockDir = dirname($socketPath);
if (!is_dir($sockDir)) {
    mkdir($sockDir, 0750, true);
}
if (file_exists($socketPath)) {
    unlink($socketPath);
}

$server = stream_socket_server("unix://{$socketPath}", $errno, $errstr);
if (!$server) {
    fwrite(STDERR, "[bridge] Failed to bind socket {$socketPath}: {$errstr} ({$errno})\n");
    exit(1);
}
chmod($socketPath, 0660);
@chgrp($socketPath, $socketGroup);

fwrite(STDOUT, "[bridge] Listening on unix://{$socketPath} (Laravel {$app->version()}, PHP " . PHP_VERSION . ")\n");
fflush(STDOUT);

while (true) {
    $conn = @stream_socket_accept($server, -1);
    if (!$conn) {
        continue;
    }
    stream_set_timeout($conn, 30);
    try {
        $line = fgets($conn, 65536);
        if ($line === false) {
            continue;
        }
        $req = json_decode($line, true);
        if (!is_array($req)) {
            fwrite($conn, json_encode(['ok' => false, 'error' => 'Invalid JSON request']) . "\n");
            continue;
        }
        $providedToken = (string) ($req['token'] ?? '');
        if (!hash_equals($expectedToken, $providedToken)) {
            fwrite($conn, json_encode(['ok' => false, 'error' => 'Unauthorized']) . "\n");
            continue;
        }
        $action = (string) ($req['action'] ?? '');
        $params = is_array($req['params'] ?? null) ? $req['params'] : [];
        $result = handleAction($action, $params, $app);
        fwrite($conn, json_encode(['ok' => true, 'data' => $result]) . "\n");
    } catch (Throwable $e) {
        if (is_resource($conn)) {
            @fwrite($conn, json_encode(['ok' => false, 'error' => substr($e->getMessage(), 0, 300)]) . "\n");
        }
    } finally {
        if (is_resource($conn)) {
            @fclose($conn);
        }
    }
}
