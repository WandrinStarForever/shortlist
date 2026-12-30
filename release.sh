#!/bin/sh
# Bump the app version everywhere so phones and browsers fetch the new files:
# the service worker cache name, and ?v= on the stylesheet, app.js and its imports.
set -e
cd "$(dirname "$0")"
n=$(sed -n "s/^const CACHE = 'snipset-v\([0-9]*\)';/\1/p" sw.js); n=$((n + 1))
sed -i "s/^const CACHE = 'snipset-v[0-9]*';/const CACHE = 'snipset-v$n';/" sw.js
sed -i -E "s#href=\"styles\.css(\?v=[0-9]+)?\"#href=\"styles.css?v=$n\"#; s#src=\"app\.js(\?v=[0-9]+)?\"#src=\"app.js?v=$n\"#" index.html
sed -i -E "s#from '\./(config|players|media|offline|native)\.js(\?v=[0-9]+)?'#from './\1.js?v=$n'#" app.js
echo "v$n"
