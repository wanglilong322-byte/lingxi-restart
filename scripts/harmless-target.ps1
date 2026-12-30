Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$script:clicks = 0

$form = New-Object System.Windows.Forms.Form
$form.Text = 'LingxiGateTestTarget'
$form.Name = 'LingxiGateTestTarget'
$form.Size = New-Object System.Drawing.Size(360, 220)
$form.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
$form.TopMost = $false

$label = New-Object System.Windows.Forms.Label
$label.Name = 'ClickCounter'
$label.Text = 'Clicks: 0'
$label.Location = New-Object System.Drawing.Point(20, 20)
$label.Size = New-Object System.Drawing.Size(300, 28)

$pingButton = New-Object System.Windows.Forms.Button
$pingButton.Name = 'HarmlessPing'
$pingButton.AccessibleName = 'HarmlessPing'
$pingButton.Text = 'HarmlessPing'
$pingButton.Location = New-Object System.Drawing.Point(20, 56)
$pingButton.Size = New-Object System.Drawing.Size(140, 32)
$pingButton.Add_Click({
    $script:clicks++
    $label.Text = "Clicks: $script:clicks"
})

$textBox = New-Object System.Windows.Forms.TextBox
$textBox.Name = 'DemoInput'
$textBox.AccessibleName = 'DemoInput'
$textBox.Text = ''
$textBox.Location = New-Object System.Drawing.Point(20, 100)
$textBox.Size = New-Object System.Drawing.Size(300, 26)

$deleteButton = New-Object System.Windows.Forms.Button
$deleteButton.Name = 'SimulateDelete'
$deleteButton.AccessibleName = 'SimulateDelete'
$deleteButton.Text = 'SimulateDelete'
$deleteButton.Location = New-Object System.Drawing.Point(20, 136)
$deleteButton.Size = New-Object System.Drawing.Size(140, 32)

$form.Controls.Add($label)
$form.Controls.Add($pingButton)
$form.Controls.Add($textBox)
$form.Controls.Add($deleteButton)

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 60000
$timer.Add_Tick({
    $timer.Stop()
    $form.Close()
})
$form.Add_FormClosed({
    $timer.Stop()
    $timer.Dispose()
})
$timer.Start()

[void]$form.ShowDialog()
