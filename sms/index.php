<?php
// Text-a-ZIP: reply with the nearest free food sites and a low-cost clinic for an NC ZIP code.
// Works as an SMS webhook (Twilio-style POST with Body, replies in TwiML) or as a test page: /sms/?zip=28206
const MAX_MILES = 25;

function reply(string $text, bool $twiml): void {
    if ($twiml) {
        header('Content-Type: text/xml; charset=utf-8');
        echo '<?xml version="1.0" encoding="UTF-8"?><Response><Message>' . htmlspecialchars($text, ENT_XML1) . '</Message></Response>';
    } else {
        header('Content-Type: text/plain; charset=utf-8');
        echo $text;
    }
    exit;
}

function miles(float $a, float $b, float $c, float $d): float {
    $r = 3958.8; $p = M_PI / 180;
    $x = sin(($c - $a) * $p / 2) ** 2 + cos($a * $p) * cos($c * $p) * sin(($d - $b) * $p / 2) ** 2;
    return 2 * $r * asin(sqrt($x));
}

function zip_point(string $zip): ?array {
    $cache = sys_get_temp_dir() . "/provide-zip-$zip.json";
    $raw = is_file($cache) ? file_get_contents($cache) : @file_get_contents("https://api.zippopotam.us/us/$zip", false,
        stream_context_create(['http' => ['timeout' => 5]]));
    if (!$raw) return null;
    $d = json_decode($raw, true);
    $place = $d['places'][0] ?? null;
    if (!$place || ($place['state abbreviation'] ?? '') !== 'NC') return null;
    if (!is_file($cache)) @file_put_contents($cache, $raw);
    return [(float)$place['latitude'], (float)$place['longitude'], $place['place name']];
}

$twiml = isset($_POST['Body']);
$input = $twiml ? $_POST['Body'] : ($_GET['zip'] ?? '');
if (!preg_match('/\b(2[78]\d{3})\b/', $input, $m)) {
    reply('Provide NC: text a North Carolina ZIP code (like 28206) to get the nearest free food and low-cost clinics. More at provide-nc.org', $twiml);
}
$pt = zip_point($m[1]);
if (!$pt) reply("Provide NC: couldn't find NC ZIP {$m[1]}. Check it and try again, or search at provide-nc.org", $twiml);
[$lat, $lng, $town] = $pt;

$sites = json_decode(file_get_contents(__DIR__ . '/sites.json'), true);
$near = ['food' => [], 'care' => []];
foreach ($sites as [$kind, $name, $slat, $slng, $addr, $phone]) {
    $d = miles($lat, $lng, $slat, $slng);
    if ($d <= MAX_MILES) $near[$kind][] = [$d, $name, $addr, $phone];
}
foreach ($near as &$list) {
    usort($list, fn($a, $b) => $a[0] <=> $b[0]);
    $seen = [];  // one entry per street address
    $list = array_values(array_filter($list, function ($s) use (&$seen) {
        $k = strtolower(preg_replace('/\W/', '', substr($s[2], 0, 10)));
        if ($k !== '' && isset($seen[$k])) return false;
        return $seen[$k] = true;
    }));
}
unset($list);

$fmt = fn($s) => sprintf('%s, %s (%.1f mi)%s', $s[1], $s[2] ?: 'call for address', $s[0], $s[3] ? ' ' . $s[3] : '');
$lines = ["Free help near $town {$m[1]}:"];
foreach (array_slice($near['food'], 0, 3) as $i => $s) $lines[] = ($i + 1) . '. ' . $fmt($s);
if (!$near['food']) $lines[] = 'No free food sites listed within ' . MAX_MILES . ' miles. Call 211 for help.';
if ($near['care']) $lines[] = 'Clinic: ' . $fmt($near['care'][0]);
$lines[] = 'Call ahead for hours. More: provide-nc.org';
reply(implode("\n", $lines), $twiml);
