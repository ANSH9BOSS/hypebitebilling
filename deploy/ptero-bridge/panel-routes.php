<?php
declare(strict_types=1);

use HypeBite\PanelAccess;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Route;

require_once __DIR__.'/PanelAccess.php';

// Register inside RouteServiceProvider under the 'web' group, BEFORE routes/base.php SPA fallback.
// Does NOT modify or replace /auth/sso/stark.
Route::middleware(['throttle:15,1'])->prefix('hypebite')->group(function () {
    Route::get('/link', function () {
        $user = Auth::user();
        if (!$user) {
            return redirect()->guest('/auth/login');
        }
        abort_if($user->root_admin, 403, 'Administrator panel accounts cannot be linked via customer self-service.');
        $html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
            .'<title>Link HypeBite Billing</title>'
            .'<style>body{margin:0;background:#0a0a0c;color:#f4f4f5;font-family:system-ui,-apple-system,sans-serif;display:grid;min-height:100vh;place-items:center;padding:24px}'
            .'.card{max-width:460px;width:100%;background:#131317;border:1px solid #27272e;border-radius:16px;padding:28px}'
            .'h1{margin:0 0 10px;font-size:20px}p{margin:0 0 18px;color:#a1a1aa;font-size:14px;line-height:1.5}'
            .'button{background:#f4f4f5;color:#0a0a0c;border:0;border-radius:10px;padding:11px 18px;font-weight:600;cursor:pointer;font-size:14px}'
            .'a{color:#d4d4d8;font-size:13px;display:inline-block;margin-top:14px}</style></head><body><div class="card">'
            .'<h1>Connect your panel account</h1>'
            .'<p>Signed in as <strong>'.e($user->username).'</strong> ('.e($user->email).'). Generate a one-time linking code to connect this Pterodactyl account to your verified HypeBite Billing account. Never share this code.</p>'
            .'<form method="post" action="/hypebite/link">'.csrf_field().'<button type="submit">Create one-time linking code</button></form>'
            .'<a href="/">Back to panel</a></div></body></html>';
        return response($html)
            ->header('Cache-Control', 'private, no-store')
            ->header('X-Frame-Options', 'DENY')
            ->header('Referrer-Policy', 'no-referrer');
    })->name('hypebite.link.form');

    Route::post('/link', function (Request $request) {
        $user = Auth::user();
        abort_if(!$user || $user->root_admin, 403);
        $code = PanelAccess::issue('link', $user);
        Log::info('hypebite.sso.link_code_issued', ['panel_user_id' => (int) $user->id, 'ip' => $request->ip()]);
        $html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
            .'<title>Your HypeBite linking code</title>'
            .'<style>body{margin:0;background:#0a0a0c;color:#f4f4f5;font-family:system-ui,-apple-system,sans-serif;display:grid;min-height:100vh;place-items:center;padding:24px}'
            .'.card{max-width:500px;width:100%;background:#131317;border:1px solid #27272e;border-radius:16px;padding:28px}'
            .'h1{margin:0 0 10px;font-size:20px}p{margin:0 0 16px;color:#a1a1aa;font-size:14px;line-height:1.5}'
            .'code{display:block;background:#0a0a0c;border:1px solid #3f3f46;border-radius:10px;padding:12px 14px;font-size:13px;word-break:break-all;user-select:all;margin-bottom:16px}'
            .'a.btn{display:inline-block;background:#f4f4f5;color:#0a0a0c;text-decoration:none;border-radius:10px;padding:10px 16px;font-weight:600;font-size:13px}'
            .'</style></head><body><div class="card">'
            .'<h1>Your one-time linking code</h1>'
            .'<p>Expires in 3 minutes and can only be used once. Paste it into <strong>Connected Pterodactyl Account</strong> on billing.hypebite.host.</p>'
            .'<code>'.e($code).'</code>'
            .'<a class="btn" href="https://billing.hypebite.host/dashboard/services">Return to Billing</a></div></body></html>';
        return response($html)
            ->header('Cache-Control', 'private, no-store')
            ->header('X-Frame-Options', 'DENY')
            ->header('Referrer-Policy', 'no-referrer');
    })->name('hypebite.link.issue');

    // Only this cross-origin POST accepts a short-lived, single-use ticket in place of a Laravel CSRF token.
    Route::post('/enter', function (Request $request) {
        $origin = (string) $request->headers->get('Origin', '');
        $allowedOrigins = ['https://billing.hypebite.host', 'null', ''];
        if (!in_array($origin, $allowedOrigins, true)) {
            Log::warning('hypebite.sso.origin_denied', ['origin' => $origin, 'ip' => $request->ip()]);
            return redirect('/auth/login', 303)->header('Cache-Control', 'private, no-store');
        }

        try {
            [$user, $identifier] = PanelAccess::consume('login', (string) $request->request->get('ticket', ''));
            $path = PanelAccess::destination($user, $identifier);
        } catch (Throwable $e) {
            Log::warning('hypebite.sso.ticket_rejected', ['reason' => substr($e->getMessage(), 0, 120), 'origin' => $origin, 'ip' => $request->ip()]);
            return response(
                '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Panel access expired</title>'
                .'<style>body{margin:0;background:#0a0a0c;color:#f4f4f5;font-family:system-ui,sans-serif;display:grid;min-height:100vh;place-items:center;padding:24px}'
                .'.card{max-width:440px;background:#131317;border:1px solid #27272e;border-radius:16px;padding:28px}'
                .'a{display:inline-block;margin-right:12px;margin-top:14px;color:#f4f4f5;font-size:14px}</style></head>'
                .'<body><div class="card"><h1>Panel sign-in expired</h1><p>This one-time access link has expired or was already used. Re-open your server from HypeBite Billing or sign in normally.</p>'
                .'<a href="https://billing.hypebite.host/dashboard/services">Back to Billing</a><a href="/auth/login">Sign in to Panel</a></div></body></html>',
                403
            )->header('Cache-Control', 'private, no-store')->header('X-Frame-Options', 'DENY');
        }

        $guard = Auth::guard('web');
        if ($guard->check()) {
            if ((int) $guard->id() !== (int) $user->id) {
                Log::warning('hypebite.sso.account_mismatch', ['expected' => (int) $user->id, 'actual' => (int) $guard->id()]);
                abort(403, 'Sign out of the other panel account before opening this server.');
            }
            Log::info('hypebite.sso.already_signed_in', ['panel_user_id' => (int) $user->id, 'dest' => $path]);
        } else {
            // Preserve Pterodactyl MFA / 2FA enforcement — never bypass TOTP via SSO.
            if ($user->use_totp || (int) config('pterodactyl.auth.2fa_required', 0) >= 2) {
                Log::info('hypebite.sso.mfa_fallback', ['panel_user_id' => (int) $user->id]);
                return redirect()->guest('/auth/login')->header('Cache-Control', 'private, no-store');
            }
            $request->session()->invalidate();
            $guard->login($user, true);
            $request->session()->regenerate();
            Log::info('hypebite.sso.login_ok', ['panel_user_id' => (int) $user->id, 'dest' => $path, 'origin' => $origin, 'ip' => $request->ip()]);
        }

        return redirect($path, 303)
            ->header('Cache-Control', 'private, no-store')
            ->header('Referrer-Policy', 'no-referrer');
    })->name('hypebite.enter')->withoutMiddleware([
        \Pterodactyl\Http\Middleware\VerifyCsrfToken::class,
        \Illuminate\Foundation\Http\Middleware\VerifyCsrfToken::class,
        \Illuminate\Foundation\Http\Middleware\ValidateCsrfToken::class,
    ]);
});
