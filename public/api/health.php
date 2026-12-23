<?php
// Uptime check: answers "ok" whenever PHP runs on this host. It loads no site code, settings or
// database on purpose, so if this fails the problem is the host's PHP service, not the website.
header('Content-Type: text/plain; charset=utf-8');
header('Cache-Control: no-store');
echo "ok\n";
