const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');

console.log('🚀 Building NO73S with Tauri v2...');
execSync('npm run tauri build', { stdio: 'inherit' });

const distDir = path.join(__dirname, '../dist');
if (!fs.existsSync(distDir)) {
  fs.mkdirSync(distDir, { recursive: true });
}

const bundleReleaseDir = path.join(__dirname, '../src-tauri/target/release/bundle');

console.log('📦 Packaging artifacts into Documents/NO73S/dist/ ...');

if (process.platform === 'darwin') {
  const macosBundle = path.join(bundleReleaseDir, 'macos');
  const dmgBundle = path.join(bundleReleaseDir, 'dmg');
  
  if (fs.existsSync(macosBundle)) {
    const files = fs.readdirSync(macosBundle);
    const appName = files.find(f => f.endsWith('.app'));
    if (appName) {
      const appPath = path.join(macosBundle, appName);
      
      // Remove old symlink or file named NO73S if present
      const oldAlias = path.join(distDir, 'NO73S');
      if (fs.existsSync(oldAlias)) {
        try {
          fs.rmSync(oldAlias, { recursive: true, force: true });
        } catch (e) {}
      }

      // Copy standalone NO73S.app into dist/NO73S.app
      const appDest = path.join(distDir, 'NO73S.app');
      if (fs.existsSync(appDest)) {
        fs.rmSync(appDest, { recursive: true, force: true });
      }
      console.log(`Copying standalone .app bundle to: ${appDest}`);
      fs.cpSync(appPath, appDest, { recursive: true });

      // Create ZIP archive
      const zipDest = path.join(distDir, 'NO73S.zip');
      console.log(`Creating ZIP: ${zipDest}`);
      execSync(`ditto -c -k --sequesterRsrc --keepParent "${appDest}" "${zipDest}"`);
    }
  }

  if (fs.existsSync(dmgBundle)) {
    const files = fs.readdirSync(dmgBundle);
    const dmgFile = files.find(f => f.endsWith('.dmg'));
    if (dmgFile) {
      const srcDmg = path.join(dmgBundle, dmgFile);
      const destDmg = path.join(distDir, 'NO73S.dmg');
      fs.copyFileSync(srcDmg, destDmg);
      console.log(`Copied DMG installer: ${destDmg}`);
    }
  }
} else {
  console.log(`Searching bundles in ${bundleReleaseDir}...`);
}

console.log('✨ Packaging complete! Artifacts are ready in Documents/NO73S/dist/');
