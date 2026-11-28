#!/usr/bin/env python3
# Remove the /*@DEBUG_HOOKS_START ... @DEBUG_HOOKS_END*/ block (window.__game + debug* cheats) from game.js for published builds.
# Keep it only for local test builds: SHERIFF_DEBUG=1.  Usage: strip_debug.py IN.js [OUT.js]   (library: strip(src))
import os,re,sys
START,END='/*@DEBUG_HOOKS_START','/*@DEBUG_HOOKS_END*/'
def debug_enabled(): return os.environ.get('SHERIFF_DEBUG')=='1'
def strip(src, keep=None):
    keep=debug_enabled() if keep is None else keep
    if keep: return src
    i,j=src.find(START),src.find(END)
    if i<0 or j<i: raise SystemExit('strip_debug: debug markers not found in game.js')
    out=src[:i]+src[j+len(END):]
    for bad in ('window.__game','debugBeatBoss','debugBalls','debugFinish','debugDie','debugHit','debugGive','debugWarp'):
        if bad in out: raise SystemExit('strip_debug: %s still present after stripping'%bad)
    return out
if __name__=='__main__':
    s=strip(open(sys.argv[1]).read())
    (open(sys.argv[2],'w').write(s) if len(sys.argv)>2 else sys.stdout.write(s))
