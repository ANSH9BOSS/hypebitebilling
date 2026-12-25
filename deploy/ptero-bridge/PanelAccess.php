<?php
declare(strict_types=1);

namespace HypeBite;

use Illuminate\Support\Facades\Cache;
use Pterodactyl\Models\User;
use Pterodactyl\Models\Server;

// Shared between the Unix socket bridge and the panel. Only hashes are used as cache keys.
final class PanelAccess
{
    public static function issue(string $purpose, User $user, string $identifier = ''): string
    {
        $token = bin2hex(random_bytes(24));
        $ttl = $purpose === 'link' ? 180 : 45;
        $saved = Cache::put('hb:'.$purpose.':'.hash('sha256', $token), [
            'id' => (int) $user->id, 'email' => strtolower($user->email),
            'identifier' => $identifier, 'until' => time() + $ttl,
            'uuid' => (string) $user->uuid,
        ], $ttl);
        if (!$saved) throw new \RuntimeException('Unable to prepare panel access.');
        return $token;
    }

    public static function consume(string $purpose, string $token): array
    {
        if (!preg_match('/^[a-f0-9]{48}$/D', $token)) throw new \RuntimeException('Invalid code.');
        $key = 'hb:'.$purpose.':'.hash('sha256', $token);
        $data = Cache::lock($key.':lock', 10)->block(2, static function () use ($key) {
            $value = Cache::get($key);
            if (!$value || !Cache::forget($key)) throw new \RuntimeException('Expired code.');
            return $value;
        });
        $user = self::customer($data['id'], $data['email']);
        if ($data['until'] <= time() || (string) $user->uuid !== $data['uuid']) {
            throw new \RuntimeException('Expired code.');
        }
        return [$user, $data['identifier']];
    }

    public static function customer(int $id, string $email): User
    {
        $user = User::find($id);
        if (!$user || $user->root_admin || strtolower($user->email) !== strtolower($email)) {
            throw new \RuntimeException('Panel identity mismatch.');
        }
        return $user;
    }

    public static function destination(User $user, string $identifier): string
    {
        if ($identifier === '') return '/';
        if (!preg_match('/^[a-zA-Z0-9_-]{1,64}$/D', $identifier) ||
            !Server::where('owner_id', $user->id)->where('uuidShort', $identifier)->exists()) {
            throw new \RuntimeException('Unknown server.');
        }
        return '/server/'.$identifier;
    }
}
