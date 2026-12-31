const { app, safeStorage } = require('electron')
const fs = require('node:fs')

app.setName('Orca Dev')
app
  .whenReady()
  .then(() => {
    const runDir = process.env.CHECK_RUN_DIR
    const file = `${runDir}/userData/antigravity-accounts/vault`
    if (
      !runDir ||
      process.env.DBUS_SESSION_BUS_ADDRESS !== `unix:path=${runDir}/run/bus` ||
      safeStorage.getSelectedStorageBackend() !== 'gnome_libsecret' ||
      !safeStorage.isEncryptionAvailable()
    ) {
      throw new Error(
        `private libsecret unavailable: backend=${safeStorage.getSelectedStorageBackend()} avail=${safeStorage.isEncryptionAvailable()}`
      )
    }
    const plain = fs.readFileSync(file, 'utf8')
    const data = safeStorage.encryptString(plain)
    if (safeStorage.decryptString(data) !== plain) {
      throw new Error('vault roundtrip mismatch')
    }
    fs.writeFileSync(file, data)
    fs.appendFileSync(`${runDir}/proof.log`, 'gnome_libsecret encrypted synthetic vault and round-tripped\n')
    app.exit(0)
  })
  .catch((err) => {
    console.error(err)
    app.exit(1)
  })
